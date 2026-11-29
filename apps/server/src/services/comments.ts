import type { Comment } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  type CommentCreateInput,
  type CommentStatus,
  type CommentUpdateInput,
  can,
  commentStatuses,
  newId,
  settingsDefaults,
  settingsSchemas,
} from '@funa-cms/shared'
import { and, asc, count, desc, eq, getTableColumns, gt, lt, or } from 'drizzle-orm'
import { commentTags, invalidate } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { decodeCursor, encodeCursor } from './cursor'
import { consumeRateLimit } from './rate-limit'

export const COMMENT_RATE_LIMIT = { windowMs: 60_000, max: 5 }
export const MAX_THREAD_DEPTH = 8
/** Comments with more links than this always wait for a person, because that's how spam looks. */
const MAX_LINKS_BEFORE_HOLD = 2
const MAX_USER_AGENT_LENGTH = 500

export interface CommentContext {
  runtime: Runtime
  actor: Actor | null
  /** The signed-in user's byline. Signed-in comments never take this from the request. */
  user: { name: string; email: string } | null
  ipAddress: string | null
  userAgent: string | null
  waitUntil?: ((work: Promise<unknown>) => void) | undefined
}

const deferOptions = (waitUntil: CommentContext['waitUntil']) => (waitUntil ? { waitUntil } : {})

const notFound = () => new ApiError(404, 'comment_not_found', 'Comment not found')
const postNotFound = () => new ApiError(404, 'post_not_found', 'Post not found')
const invalid = (code: string, message: string) => new ApiError(400, code, message)

/** A missing or damaged setting falls back to the cautious default, not to an open door. */
export async function readCommentPolicy(runtime: Runtime) {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'comments.policy'))
  const parsed = settingsSchemas['comments.policy'].safeParse(row?.value)
  return parsed.success ? parsed.data : settingsDefaults['comments.policy']
}

const countLinks = (text: string) => text.match(/https?:\/\/|www\./gi)?.length ?? 0

/**
 * The only comment fields anyone may see without moderation rights. Listed by hand so a column added
 * later stays private until someone chooses to expose it. Email and IP address must never appear here.
 */
function publicComment(comment: Comment) {
  return {
    id: comment.id,
    postId: comment.postId,
    parentId: comment.parentId,
    authorName: comment.authorName,
    authorUrl: comment.authorUrl,
    content: comment.content,
    createdAt: comment.createdAt,
  }
}

export interface CreatedComment extends ReturnType<typeof publicComment> {
  /** Tells the visitor whether their comment is live or waiting for approval. */
  status: CommentStatus
}

async function checkParent(
  context: CommentContext,
  postId: string,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return
  const { db, schema } = commonQueries(context.runtime.handle)
  let currentId: string | null = parentId
  for (let depth = 1; currentId; depth += 1) {
    if (depth >= MAX_THREAD_DEPTH)
      throw invalid('thread_too_deep', 'This thread is nested too deeply')
    const [row]: { postId: string; parentId: string | null; status: CommentStatus }[] = await db
      .select({
        postId: schema.comments.postId,
        parentId: schema.comments.parentId,
        status: schema.comments.status,
      })
      .from(schema.comments)
      .where(eq(schema.comments.id, currentId))
    // A hidden comment is treated as missing, so replying can't reveal that it exists.
    if (!row || row.postId !== postId || (currentId === parentId && row.status !== 'approved')) {
      throw invalid('parent_not_found', 'The comment you are replying to does not exist')
    }
    currentId = row.parentId
  }
}

export async function createComment(
  context: CommentContext,
  input: CommentCreateInput,
): Promise<CreatedComment> {
  const { runtime, actor, user, ipAddress, userAgent, waitUntil } = context

  // A bot gets the same answer as a person, so it has no reason to change its behavior.
  if (input.website) {
    return {
      id: newId(),
      postId: input.postId,
      parentId: input.parentId,
      authorName: input.authorName ?? '',
      authorUrl: null,
      content: input.content,
      createdAt: new Date(),
      status: 'pending',
    }
  }

  const isModerator = actor ? can(actor.role, 'comment.moderate') : false
  const queries = commonQueries(runtime.handle)
  // Before any other database work, so a flood costs as little as possible.
  if (!isModerator) {
    await consumeRateLimit(
      queries,
      `comment:${actor?.id ?? ipAddress ?? 'unknown'}`,
      COMMENT_RATE_LIMIT,
    )
  }

  const policy = await readCommentPolicy(runtime)
  if (policy.requireSignIn && !actor) {
    throw new ApiError(401, 'unauthenticated', 'You need to sign in to comment')
  }

  const { db, schema } = queries
  const [post] = await db
    .select({
      type: schema.posts.type,
      status: schema.posts.status,
      commentsEnabled: schema.posts.commentsEnabled,
    })
    .from(schema.posts)
    .where(eq(schema.posts.id, input.postId))
  // Unpublished posts look absent, so commenting can't be used to find drafts.
  if (post?.status !== 'published') throw postNotFound()
  const supportsComments = runtime.content.getPostType(post.type)?.supports.includes('comments')
  if (!supportsComments || !post.commentsEnabled) {
    throw new ApiError(403, 'comments_closed', 'Comments are closed on this post')
  }

  const authorName = user?.name ?? input.authorName
  const authorEmail = user?.email ?? input.authorEmail
  if (!authorName || !authorEmail) {
    throw invalid('author_required', 'A name and email address are required to comment')
  }

  await checkParent(context, input.postId, input.parentId)

  const [duplicate] = await db
    .select({ id: schema.comments.id })
    .from(schema.comments)
    .where(
      and(
        eq(schema.comments.postId, input.postId),
        eq(schema.comments.authorEmail, authorEmail),
        eq(schema.comments.content, input.content),
      ),
    )
    .limit(1)
  if (duplicate) {
    throw new ApiError(409, 'duplicate_comment', 'You have already posted this comment')
  }

  const needsReview = policy.holdForModeration || countLinks(input.content) > MAX_LINKS_BEFORE_HOLD
  const draft = await runtime.hooks.applyFilters(
    'comment:beforeSave',
    {
      content: input.content,
      authorName,
      authorEmail,
      authorUrl: input.authorUrl ?? null,
      status: isModerator || !needsReview ? 'approved' : 'pending',
    },
    { postId: input.postId, actor, ipAddress, userAgent },
  )

  const [comment] = await db
    .insert(schema.comments)
    .values({
      ...draft,
      postId: input.postId,
      parentId: input.parentId,
      authorId: actor?.id ?? null,
      ipAddress,
      userAgent: userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
    })
    .returning()
  if (!comment) throw new Error('The comment was not saved')
  // Held comments aren't public, so a burst of spam waiting for review leaves the cache alone.
  if (comment.status === 'approved') {
    await invalidate(runtime.handle, commentTags(comment.postId))
  }

  runtime.hooks.deferAction('comment:onCreate', { comment, actor }, deferOptions(waitUntil))
  return { ...publicComment(comment), status: comment.status }
}

/** Approved comments only, oldest first, for anyone who can read the post. */
export async function listPublicComments(
  runtime: Runtime,
  postId: string,
  options: { limit: number; cursor?: string | undefined },
) {
  const { db, schema } = commonQueries(runtime.handle)
  const { comments } = schema
  const after = options.cursor ? decodeCursor(options.cursor) : undefined
  const at = after ? new Date(after.at) : undefined
  const visible = and(eq(comments.postId, postId), eq(comments.status, 'approved'))

  const rows = await db
    .select()
    .from(comments)
    .where(
      and(
        visible,
        at && after
          ? or(
              gt(comments.createdAt, at),
              and(eq(comments.createdAt, at), gt(comments.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(comments.createdAt), asc(comments.id))
    .limit(options.limit + 1)

  const [total] = await db.select({ total: count() }).from(comments).where(visible)
  const items = rows.slice(0, options.limit)
  const last = items.at(-1)
  return {
    items: items.map(publicComment),
    total: total?.total ?? 0,
    nextCursor:
      rows.length > options.limit && last
        ? encodeCursor({ at: last.createdAt.getTime(), id: last.id })
        : null,
  }
}

/** The moderation queue, newest first. Moderators see email and IP address, for spotting abuse. */
export async function listCommentsForModeration(
  runtime: Runtime,
  options: {
    status: CommentStatus
    postId?: string | undefined
    limit: number
    cursor?: string | undefined
  },
) {
  const { db, schema } = commonQueries(runtime.handle)
  const { comments, posts } = schema
  const after = options.cursor ? decodeCursor(options.cursor) : undefined
  const at = after ? new Date(after.at) : undefined

  const rows = await db
    // The post's title too, so the queue can say what each comment is about without a lookup per row.
    .select({ ...getTableColumns(comments), postTitle: posts.title, postType: posts.type })
    .from(comments)
    .innerJoin(posts, eq(posts.id, comments.postId))
    .where(
      and(
        eq(comments.status, options.status),
        options.postId ? eq(comments.postId, options.postId) : undefined,
        at && after
          ? or(
              lt(comments.createdAt, at),
              and(eq(comments.createdAt, at), lt(comments.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(options.limit + 1)

  const items = rows.slice(0, options.limit)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      rows.length > options.limit && last
        ? encodeCursor({ at: last.createdAt.getTime(), id: last.id })
        : null,
  }
}

/** How many comments are in each state, for the queue's tabs and the admin's pending badge. */
export async function countComments(runtime: Runtime, postId?: string) {
  const { db, schema } = commonQueries(runtime.handle)
  const { comments } = schema
  const rows = await db
    .select({ status: comments.status, total: count() })
    .from(comments)
    .where(postId ? eq(comments.postId, postId) : undefined)
    .groupBy(comments.status)
  const totals = new Map(rows.map((row) => [row.status, Number(row.total)]))
  return Object.fromEntries(
    commentStatuses.map((status) => [status, totals.get(status) ?? 0]),
  ) as Record<CommentStatus, number>
}

export async function updateComment(
  context: Pick<CommentContext, 'runtime' | 'actor' | 'waitUntil'>,
  id: string,
  input: CommentUpdateInput,
): Promise<Comment> {
  const { runtime, actor, waitUntil } = context
  const { db, schema } = commonQueries(runtime.handle)
  const [previous] = await db.select().from(schema.comments).where(eq(schema.comments.id, id))
  if (!previous) throw notFound()

  const changes = {
    ...(input.status === undefined ? {} : { status: input.status }),
    ...(input.content === undefined ? {} : { content: input.content }),
  }
  const [comment] = await db
    .update(schema.comments)
    .set(changes)
    .where(eq(schema.comments.id, id))
    .returning()
  if (!comment) throw notFound()
  if (comment.status === 'approved' || previous.status === 'approved') {
    await invalidate(runtime.handle, commentTags(comment.postId))
  }

  if (comment.status !== previous.status) {
    runtime.hooks.deferAction(
      'comment:onStatusChange',
      { comment, previousStatus: previous.status, actor },
      deferOptions(waitUntil),
    )
  }
  return comment
}

export async function deleteComment(runtime: Runtime, id: string): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  // Replies lose their parent with it, which changes what readers see even if this one was hidden.
  const [reply] = await db
    .select({ id: schema.comments.id })
    .from(schema.comments)
    .where(eq(schema.comments.parentId, id))
    .limit(1)
  const removed = await db
    .delete(schema.comments)
    .where(eq(schema.comments.id, id))
    .returning({ postId: schema.comments.postId, status: schema.comments.status })
  const [comment] = removed
  if (!comment) throw notFound()
  if (comment.status === 'approved' || reply) {
    await invalidate(runtime.handle, commentTags(comment.postId))
  }
}
