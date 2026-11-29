import type { Comment } from '@funa-cms/db'
import type { CommonQueries } from '@funa-cms/db/common'
import { and, asc, count, eq, inArray, isNull, lt, notInArray, or, type SQL } from 'drizzle-orm'
import { MAX_THREAD_DEPTH } from './comments'
import { inSlices } from './slices'

/** Threads per page of comments. A thread is a top-level comment with all its replies. */
export const THREADS_PER_PAGE = 50
/** The most comments one page carries, replies included, so a huge thread can't make a huge page. */
export const MAX_COMMENTS_PER_PAGE = 500

export interface SiteComment {
  id: string
  authorName: string
  /** Only ever http or https, checked when the comment was posted. */
  authorUrl: string | null
  content: string
  createdAt: Date
  /** Whether a reply is allowed here. Threads can't nest without end. */
  canReply: boolean
  replies: SiteComment[]
}

export interface SiteComments {
  /** Approved comments on the post, on every page. */
  total: number
  page: number
  totalPages: number
  threads: SiteComment[]
  /** True when a page reached `MAX_COMMENTS_PER_PAGE` and left some replies out. */
  truncated: boolean
}

type Row = Pick<Comment, 'id' | 'parentId' | 'authorName' | 'authorUrl' | 'content' | 'createdAt'>

/** Oldest first, and by id for comments made in the same millisecond, as the queries order them. */
const byTime = (a: Row, b: Row) =>
  a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * A comment starts a thread when it has no parent, or its parent isn't public (held, spam or
 * trashed): its replies are shown rather than hidden along with it.
 */
function startsThread(queries: CommonQueries, postId: string): SQL {
  const { db, schema } = queries
  const { comments } = schema
  const approvedIds = db
    .select({ id: comments.id })
    .from(comments)
    .where(and(eq(comments.postId, postId), eq(comments.status, 'approved')))
  return and(
    eq(comments.postId, postId),
    eq(comments.status, 'approved'),
    or(isNull(comments.parentId), notInArray(comments.parentId, approvedIds)),
  ) as SQL
}

/**
 * How deep each comment really is, counting parents that aren't public, since that is what replying
 * is checked against. Loaded level by level for all of them at once.
 */
async function depthsOf(
  queries: CommonQueries,
  rows: readonly Row[],
): Promise<Map<string, number>> {
  const { db, schema } = queries
  const parentOf = new Map<string, string | null>(rows.map((row) => [row.id, row.parentId]))
  let missing = [...new Set(rows.map((row) => row.parentId))].filter(
    (id): id is string => id !== null && !parentOf.has(id),
  )
  for (let level = 0; missing.length > 0 && level < MAX_THREAD_DEPTH; level += 1) {
    const found = await inSlices(missing, (slice) =>
      db
        .select({ id: schema.comments.id, parentId: schema.comments.parentId })
        .from(schema.comments)
        .where(inArray(schema.comments.id, slice)),
    )
    for (const row of found) parentOf.set(row.id, row.parentId)
    missing = [...new Set(found.map((row) => row.parentId))].filter(
      (id): id is string => id !== null && !parentOf.has(id),
    )
  }
  const depths = new Map<string, number>()
  for (const row of rows) {
    let depth = 1
    let parentId = row.parentId
    // Past the limit the exact number doesn't matter: no reply is allowed either way.
    while (parentId && depth <= MAX_THREAD_DEPTH) {
      depth += 1
      parentId = parentOf.get(parentId) ?? null
    }
    depths.set(row.id, depth)
  }
  return depths
}

const COLUMNS = (queries: CommonQueries) => {
  const { comments } = queries.schema
  return {
    id: comments.id,
    parentId: comments.parentId,
    authorName: comments.authorName,
    authorUrl: comments.authorUrl,
    content: comments.content,
    createdAt: comments.createdAt,
  }
}

/** One page of a post's approved comments, as threads, oldest first. */
export async function commentThreads(
  queries: CommonQueries,
  postId: string,
  requestedPage: number,
): Promise<SiteComments> {
  const { db, schema } = queries
  const { comments } = schema
  const starts = startsThread(queries, postId)
  const [[threadCount], [approvedCount]] = await Promise.all([
    db.select({ total: count() }).from(comments).where(starts),
    db
      .select({ total: count() })
      .from(comments)
      .where(and(eq(comments.postId, postId), eq(comments.status, 'approved'))),
  ])
  const totalPages = Math.max(1, Math.ceil(Number(threadCount?.total ?? 0) / THREADS_PER_PAGE))
  // A link to a page that no longer exists, after comments were removed, shows the last one.
  const page = Math.min(Math.max(1, requestedPage), totalPages)

  const roots: Row[] = await db
    .select(COLUMNS(queries))
    .from(comments)
    .where(starts)
    .orderBy(asc(comments.createdAt), asc(comments.id))
    .limit(THREADS_PER_PAGE)
    .offset((page - 1) * THREADS_PER_PAGE)

  // Replies, a level at a time, until the page is full. One more than there's room for is asked for,
  // so a full page knows whether it left anything out.
  const all: Row[] = [...roots]
  let truncated = false
  let level = roots.map((row) => row.id)
  for (let depth = 1; level.length > 0 && depth < MAX_THREAD_DEPTH; depth += 1) {
    const room = MAX_COMMENTS_PER_PAGE - all.length
    const replies = (
      await inSlices(level, (slice) =>
        db
          .select(COLUMNS(queries))
          .from(comments)
          .where(and(inArray(comments.parentId, slice), eq(comments.status, 'approved')))
          .orderBy(asc(comments.createdAt), asc(comments.id))
          .limit(room + 1),
      )
    ).sort(byTime)
    if (replies.length > room) {
      truncated = true
      replies.length = room
    }
    all.push(...replies)
    if (truncated) break
    level = replies.map((row) => row.id)
  }

  const depths = await depthsOf(queries, all)
  const byId = new Map<string, SiteComment>()
  for (const row of all) {
    byId.set(row.id, {
      id: row.id,
      authorName: row.authorName,
      authorUrl: row.authorUrl,
      content: row.content,
      createdAt: row.createdAt,
      canReply: (depths.get(row.id) ?? MAX_THREAD_DEPTH) < MAX_THREAD_DEPTH,
      replies: [],
    })
  }
  const rootIds = new Set(roots.map((row) => row.id))
  for (const row of all) {
    if (rootIds.has(row.id) || !row.parentId) continue
    byId.get(row.parentId)?.replies.push(byId.get(row.id) as SiteComment)
  }
  return {
    total: Number(approvedCount?.total ?? 0),
    page,
    totalPages,
    threads: roots.map((row) => byId.get(row.id) as SiteComment),
    truncated,
  }
}

/**
 * The page of comments a comment appears on: its thread's page. Used to send someone straight to the
 * comment they just posted.
 */
export async function commentPageOf(queries: CommonQueries, commentId: string): Promise<number> {
  const { db, schema } = queries
  const { comments } = schema
  // Walk up to the comment that starts its thread: the first with no public parent.
  let current: (Row & { postId: string; status: string }) | undefined
  let id: string | null = commentId
  for (let depth = 0; id && depth <= MAX_THREAD_DEPTH; depth += 1) {
    const [row] = await db
      .select({ ...COLUMNS(queries), postId: comments.postId, status: comments.status })
      .from(comments)
      .where(eq(comments.id, id))
    if (!row) break
    if (row.status !== 'approved') break
    current = row
    id = row.parentId
  }
  if (!current) return 1
  const [before] = await db
    .select({ total: count() })
    .from(comments)
    .where(
      and(
        startsThread(queries, current.postId),
        or(
          lt(comments.createdAt, current.createdAt),
          and(eq(comments.createdAt, current.createdAt), lt(comments.id, current.id)),
        ),
      ),
    )
  return Math.floor(Number(before?.total ?? 0) / THREADS_PER_PAGE) + 1
}
