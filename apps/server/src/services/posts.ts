import {
  mediaIdsOf,
  type PostContentDraft,
  type RenderOptions,
  renderAst,
  savedSectionIds,
  searchTextOf,
} from '@funa-cms/core-sdk'
import type { NewRevision, Post } from '@funa-cms/db'
import {
  atomicWrite,
  type CommonDatabase,
  type CommonQueries,
  commonQueries,
  constraintViolation,
} from '@funa-cms/db/common'
import {
  type Actor,
  type AstDoc,
  type AstNode,
  addsCode,
  applyJsonPatch,
  can,
  canDeletePost,
  canEditPost,
  canPublishPost,
  canReadPost,
  containsNullCharacter,
  createJsonPatch,
  isPluginBlockType,
  isReservedFirstSegment,
  isSitePartSlug,
  type JsonPatch,
  newId,
  type PostCreateInput,
  type PostStatus,
  type PostUpdateInput,
  REVISION_SNAPSHOT_INTERVAL,
  SAVED_SECTION_TYPE,
  SITE_PART_TYPE,
} from '@funa-cms/shared'
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { bumpTags, cacheTags, postTags } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { decodeCursor, encodeCursor } from './cursor'
import { publicImage } from './media'
import { IN_LIST_SLICE } from './slices'

export interface SaveContext {
  runtime: Runtime
  /** Null when the system is acting, such as the scheduler. */
  actor: Actor | null
  /** Keeps background hook work alive after the response, on platforms that need it. */
  waitUntil?: ((work: Promise<unknown>) => void) | undefined
}

/** How far ahead of the server's clock a "published now" time may be, to allow for clock drift. */
const PUBLISH_CLOCK_SKEW_MS = 60_000
const MAX_ANCESTOR_DEPTH = 64

const notFound = () => new ApiError(404, 'post_not_found', 'Post not found')
const forbidden = () => new ApiError(403, 'forbidden', 'You do not have permission to do this')
const invalid = (code: string, message: string) => new ApiError(400, code, message)

const versionConflict = (currentVersion?: number) =>
  new ApiError(
    409,
    'version_conflict',
    'This post was changed by someone else. Reload it and apply your changes again.',
    currentVersion === undefined ? undefined : { currentVersion },
  )

/** Drafts and posts awaiting review, which anyone who can write may move between. */
const isUnreviewed = (status: PostStatus) => status === 'draft' || status === 'pending'

/** Plugin schemas allow unknown keys, so this is checked separately. See `textSchema`. */
function checkMeta(meta: unknown): void {
  if (containsNullCharacter(meta))
    throw invalid('invalid_meta', 'Meta must not contain null characters')
}

async function findPost({ db, schema }: CommonQueries, id: string): Promise<Post | undefined> {
  const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, id))
  return post
}

/** Anonymous visitors see published posts. Otherwise a post they can't read looks like it isn't there. */
export const isReadable = (actor: Actor | null, post: Post): boolean =>
  actor ? canReadPost(actor, post) : post.status === 'published'

function checkPublishTime(status: PostStatus, publishedAt: Date | null): void {
  if (status !== 'published' && status !== 'scheduled') return
  if (!publishedAt) {
    throw invalid('published_at_required', `A ${status} post needs a publication time`)
  }
  const now = Date.now()
  if (status === 'published' && publishedAt.getTime() > now + PUBLISH_CLOCK_SKEW_MS) {
    throw invalid('published_at_in_future', 'To publish in the future, schedule the post instead')
  }
  if (status === 'scheduled' && publishedAt.getTime() <= now) {
    throw invalid('scheduled_at_in_past', 'A scheduled post needs a publication time in the future')
  }
}

async function checkFeaturedImage(
  { db, schema }: CommonQueries,
  featuredImageId: string | null,
): Promise<void> {
  if (!featuredImageId) return
  const [image] = await db
    .select({ mimeType: schema.media.mimeType })
    .from(schema.media)
    .where(eq(schema.media.id, featuredImageId))
  if (!image) throw invalid('featured_image_not_found', 'The featured image does not exist')
  if (!image.mimeType.startsWith('image/')) {
    throw invalid('featured_image_not_image', 'The featured image must be an image')
  }
}

/**
 * Top-level pages share the site's first address segment with taxonomies, other post types and the
 * site's own routes. True when this post would sit at one of those addresses and never be reachable.
 */
export async function addressTaken(
  { db, schema }: CommonQueries,
  runtime: Runtime,
  post: { type: string; slug: string; parentId: string | null },
): Promise<boolean> {
  if (post.type !== 'page' || post.parentId !== null) return false
  const taken =
    isReservedFirstSegment(post.slug) ||
    runtime.content
      .listPostTypes()
      .some((type) => type.slug === post.slug && type.slug !== 'post' && type.slug !== 'page')
  if (taken) return true
  const [taxonomy] = await db
    .select({ slug: schema.taxonomies.slug })
    .from(schema.taxonomies)
    .where(eq(schema.taxonomies.slug, post.slug))
  return taxonomy !== undefined
}

/**
 * A site's header and footer show on every page, so changing them is the theme manager's call, and
 * each is named by its slug: `header` or `footer`, at the top level.
 */
function checkSitePart(actor: Actor | null, post: { type: string; slug: string }): void {
  if (post.type !== SITE_PART_TYPE) return
  if (actor && !can(actor.role, 'theme.manage')) throw forbidden()
  if (!isSitePartSlug(post.slug)) {
    throw invalid('invalid_site_part', 'A site part is either the header or the footer')
  }
}

/**
 * A saved section is drawn on other people's pages, so saving one is a publishing decision. And it
 * can't hold another kept in sync, which could go round in a loop.
 */
function checkSavedSection(
  actor: Actor | null,
  type: string,
  contentAst: AstDoc | undefined,
): void {
  if (type !== SAVED_SECTION_TYPE) return
  if (actor && !can(actor.role, 'post.publish')) throw forbidden()
  if (contentAst && savedSectionIds(contentAst).length > 0) {
    throw invalid(
      'saved_section_nested',
      'A saved section can’t hold another one kept in sync. Make it a copy first.',
    )
  }
}

/**
 * A page's CSS, and HTML elements' code, run on the site as they are, so only those who hold
 * `code.manage` may add or change them. Anyone who can edit the page may still move or remove what's
 * there. Checked on what the person sent, not on what plugins' filters make of it, which is theirs.
 */
export function checkCode(
  actor: Actor | null,
  previous: Pick<Post, 'meta' | 'contentAst'> | null,
  next: Pick<Post, 'meta' | 'contentAst'>,
): void {
  if (!actor || can(actor.role, 'code.manage')) return
  if (addsCode(previous, next)) {
    throw new ApiError(
      403,
      'code_not_allowed',
      'Only a super admin can add or change code: a page’s CSS, or what an HTML element holds.',
    )
  }
}

/**
 * Every plugin block in a post must have settings its plugin accepts. A block no active plugin draws
 * is kept as it is, so turning a plugin off and on again loses nothing.
 */
function checkBlocks(runtime: Runtime, document: AstDoc): void {
  const stack: AstNode[] = [...document.content]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node) continue
    if (isPluginBlockType(node.type)) {
      const checked = runtime.content.checkBlock(node.type, node.attrs)
      if (checked && !checked.ok) {
        const label = runtime.content.getBlock(node.type)?.label ?? node.type
        throw invalid(
          'invalid_block',
          `The block “${label}” can’t use its settings: ${checked.message}`,
        )
      }
    }
    if (node.content) stack.push(...node.content)
  }
}

/** Refuses a slug that `addressTaken` says would be unreachable. */
async function checkAddress(
  queries: CommonQueries,
  runtime: Runtime,
  post: { type: string; slug: string; parentId: string | null },
): Promise<void> {
  if (await addressTaken(queries, runtime, post)) {
    throw invalid('slug_reserved', 'The site already uses this address. Choose another slug.')
  }
}

/**
 * Deleting a parent moves its children to the top level. Refused when one of them would then share an
 * address with another top-level post, or with one the site already uses, so no page goes missing.
 */
async function checkOrphanedAddresses(
  queries: CommonQueries,
  runtime: Runtime,
  parent: Post,
): Promise<void> {
  const { db, schema } = queries
  const children = await db
    .select({ slug: schema.posts.slug })
    .from(schema.posts)
    .where(eq(schema.posts.parentId, parent.id))
  const slugs = [...new Set(children.map((child) => child.slug))]
  const refuse = (slug: string, reason: string) =>
    new ApiError(
      409,
      'children_would_clash',
      `"${slug}", which is under this one, would move to the top level, where ${reason}. Rename or move it first.`,
    )

  for (let start = 0; start < slugs.length; start += IN_LIST_SLICE) {
    const slice = slugs.slice(start, start + IN_LIST_SLICE)
    const [clash] = await db
      .select({ slug: schema.posts.slug })
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.type, parent.type),
          isNull(schema.posts.parentId),
          inArray(schema.posts.slug, slice),
          ne(schema.posts.id, parent.id),
        ),
      )
      .limit(1)
    if (clash) throw refuse(clash.slug, 'another one already has that address')
  }
  // Only pages share the first segment of an address with the rest of the site.
  if (parent.type !== 'page') return
  const otherTypes = new Set(
    runtime.content
      .listPostTypes()
      .map((type) => type.slug)
      .filter((slug) => slug !== 'post' && slug !== 'page'),
  )
  for (const slug of slugs) {
    if (isReservedFirstSegment(slug) || otherTypes.has(slug)) {
      throw refuse(slug, 'the site already uses that address')
    }
  }
  for (let start = 0; start < slugs.length; start += IN_LIST_SLICE) {
    const [taxonomy] = await db
      .select({ slug: schema.taxonomies.slug })
      .from(schema.taxonomies)
      .where(inArray(schema.taxonomies.slug, slugs.slice(start, start + IN_LIST_SLICE)))
      .limit(1)
    if (taxonomy) throw refuse(taxonomy.slug, 'the site already uses that address')
  }
}

async function checkParent(
  { db, schema }: CommonQueries,
  runtime: Runtime,
  options: { postType: string; postId: string | null; parentId: string | null },
): Promise<void> {
  const { postType, postId, parentId } = options
  if (!parentId) return
  if (!runtime.content.getPostType(postType)?.hierarchical) {
    throw invalid('not_hierarchical', `Posts of type "${postType}" cannot have a parent`)
  }
  // Walks up from the new parent. Reaching this post means the change would create a loop, and the
  // database can only catch the one-step case.
  let currentId: string | null = parentId
  for (let depth = 0; currentId; depth += 1) {
    if (currentId === postId) throw invalid('parent_cycle', 'A post cannot be its own ancestor')
    if (depth >= MAX_ANCESTOR_DEPTH) throw invalid('parent_too_deep', 'Pages are nested too deeply')
    const [ancestor]: { type: string; parentId: string | null }[] = await db
      .select({ type: schema.posts.type, parentId: schema.posts.parentId })
      .from(schema.posts)
      .where(eq(schema.posts.id, currentId))
    if (!ancestor) throw invalid('parent_not_found', 'The parent does not exist')
    if (ancestor.type !== postType) {
      throw invalid('parent_wrong_type', 'A parent must be the same post type')
    }
    currentId = ancestor.parentId
  }
}

/** The uploads a document's images refer to, by id, for the renderer to write `<picture>`s. */
async function uploadedImages(runtime: Runtime, ids: readonly string[]) {
  const { db, schema } = commonQueries(runtime.handle)
  const found = new Map<string, NonNullable<ReturnType<typeof publicImage>>>()
  for (let start = 0; start < ids.length; start += IN_LIST_SLICE) {
    const rows = await db
      .select()
      .from(schema.media)
      .where(inArray(schema.media.id, ids.slice(start, start + IN_LIST_SLICE)))
    for (const row of rows) {
      const image = publicImage(runtime.config, row)
      if (image) found.set(row.id, image)
    }
  }
  return found
}

/**
 * Writes a post's words as plain text beside it, for the site's search, from its drawn HTML. For a
 * batch, after the post's own insert or update.
 */
export function searchTextRow(
  db: CommonDatabase,
  schema: CommonQueries['schema'],
  post: Pick<Post, 'id' | 'contentHtml'>,
) {
  const text = searchTextOf(post.contentHtml ?? '')
  return db
    .insert(schema.postSearch)
    .values({ postId: post.id, text })
    .onConflictDoUpdate({ target: schema.postSearch.postId, set: { text } })
}

/** The HTML visitors see, made with the plugins' render filters and pictures for uploaded images. */
export async function renderContent(
  runtime: Runtime,
  post: Post,
  /** What a header, footer or template shows of the site, the post or the list it's drawing. */
  drawing: Pick<
    RenderOptions,
    'site' | 'post' | 'listing' | 'lists' | 'headingIds' | 'onHeading'
  > = {},
): Promise<string> {
  const { hooks } = runtime
  const context = { post }
  const ast = await hooks.applyFilters('post:beforeRender', post.contentAst, context)
  const saved = await savedSections(runtime, savedSectionIds(ast))
  const images = await uploadedImages(runtime, [
    ...mediaIdsOf(ast),
    ...[...saved.values()].flatMap((doc) => mediaIdsOf(doc)),
  ])
  return hooks.applyFilters(
    'post:afterRender',
    renderAst(ast, {
      ...drawing,
      image: (id) => images.get(id),
      sections: (id) => saved.get(id),
      blocks: (type, attrs) => runtime.content.renderBlock(type, attrs),
    }),
    context,
  )
}

/**
 * Saved sections by id, as they are now. Only published ones: one set back to a draft or archived
 * stops showing wherever it's used, until it's published again. Any that have gone are missing too.
 */
async function savedSections(
  runtime: Runtime,
  ids: readonly string[],
): Promise<Map<string, AstDoc>> {
  const found = new Map<string, AstDoc>()
  if (ids.length === 0) return found
  const { db, schema } = commonQueries(runtime.handle)
  for (let start = 0; start < ids.length; start += IN_LIST_SLICE) {
    const rows = await db
      .select({ id: schema.posts.id, contentAst: schema.posts.contentAst })
      .from(schema.posts)
      .where(
        and(
          inArray(schema.posts.id, ids.slice(start, start + IN_LIST_SLICE)),
          eq(schema.posts.type, SAVED_SECTION_TYPE),
          eq(schema.posts.status, 'published'),
        ),
      )
    for (const row of rows) found.set(row.id, row.contentAst)
  }
  return found
}

/**
 * The posts that show a saved section kept in sync. The text search finds candidates on every
 * engine; each is then checked properly, so a post that merely mentions the id doesn't count.
 */
export async function postsUsingSavedSection(
  queries: CommonQueries,
  savedId: string,
): Promise<Post[]> {
  const { db, schema } = queries
  const candidates = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        ne(schema.posts.type, SAVED_SECTION_TYPE),
        sql`cast(${schema.posts.contentAst} as text) like ${`%${savedId}%`}`,
      ),
    )
  return candidates.filter((post) => savedSectionIds(post.contentAst).includes(savedId))
}

/**
 * A saved section changed: every post showing it is drawn again, so pages, feeds and the API all show
 * the new version. Only the drawn HTML changes; the posts keep their versions and history.
 */
async function redrawSavedSectionUsers(runtime: Runtime, savedId: string): Promise<void> {
  const queries = commonQueries(runtime.handle)
  const { schema } = queries
  const users = await postsUsingSavedSection(queries, savedId)
  const tags: string[] = []
  for (const post of users) {
    const contentHtml = await renderContent(runtime, post)
    if (contentHtml === post.contentHtml) continue
    await atomicWrite(runtime.handle, (db) => [
      db
        .update(schema.posts)
        .set({ contentHtml, updatedAt: post.updatedAt })
        .where(eq(schema.posts.id, post.id)),
      searchTextRow(db, schema, { id: post.id, contentHtml }),
    ])
    if (post.status === 'published') tags.push(...postTags(post))
  }
  if (tags.length > 0) await bumpTags(queries.db, schema, [...new Set(tags)])
}

/**
 * Snapshots go at the start of each interval, so restoring any version replays a bounded number of
 * patches. A patch larger than the document it describes is stored as a snapshot as well.
 */
export function revisionFor(
  post: Post,
  previousAst: AstDoc | null,
  authorId: string | null,
  message: string | null,
): NewRevision {
  const base = {
    postId: post.id,
    version: post.version,
    title: post.title,
    excerpt: post.excerpt,
    meta: post.meta,
    message,
    authorId,
  }
  if (previousAst && (post.version - 1) % REVISION_SNAPSHOT_INTERVAL !== 0) {
    const contentPatch = createJsonPatch(previousAst, post.contentAst)
    if (JSON.stringify(contentPatch).length < JSON.stringify(post.contentAst).length) {
      return { ...base, kind: 'diff', contentPatch }
    }
  }
  return { ...base, kind: 'snapshot', contentAst: post.contentAst }
}

/** Translates database constraint failures into errors the client can act on. */
function asSaveError(error: unknown, conflictVersion?: number): unknown {
  const violation = constraintViolation(error)
  if (!violation) return error
  if (violation.kind === 'unique' && violation.target.includes('revisions')) {
    return versionConflict(conflictVersion)
  }
  if (violation.kind === 'unique' && violation.target.includes('slug')) {
    return new ApiError(409, 'slug_taken', 'Another post already uses this address')
  }
  if (violation.kind === 'foreign_key') {
    // The earlier checks passed, so the row was deleted while this save was running.
    return new ApiError(409, 'reference_gone', 'Something this post refers to no longer exists')
  }
  return error
}

function fireEvents(context: SaveContext, post: Post, previous: Post | null): void {
  const { runtime, actor, waitUntil } = context
  const options = waitUntil ? { waitUntil } : {}
  const event = { post, previous, actor }
  const wasPublished = previous?.status === 'published'
  const isPublished = post.status === 'published'

  runtime.hooks.deferAction('post:onSave', event, options)
  if (post.status === 'pending' && previous?.status !== 'pending') {
    runtime.hooks.deferAction('post:onSubmit', event, options)
  }
  if (isPublished && !wasPublished) runtime.hooks.deferAction('post:onPublish', event, options)
  if (wasPublished && !isPublished) runtime.hooks.deferAction('post:onUnpublish', event, options)
}

const contentDraftOf = (source: PostContentDraft): PostContentDraft => ({
  slug: source.slug,
  title: source.title,
  excerpt: source.excerpt,
  contentAst: source.contentAst,
  featuredImageId: source.featuredImageId,
  locale: source.locale,
  direction: source.direction,
  meta: source.meta,
})

export async function createPost(context: SaveContext, input: PostCreateInput): Promise<Post> {
  const { runtime, actor } = context
  if (!actor) throw forbidden()
  if (!can(actor.role, 'post.create')) throw forbidden()

  const parsed = runtime.content.postSchemasFor(input.type).create.parse(input)
  if (!runtime.content.getPostType(parsed.type)) {
    throw invalid('unknown_post_type', `Post type "${parsed.type}" is not registered`)
  }
  checkSitePart(actor, parsed)
  checkSavedSection(actor, parsed.type, parsed.contentAst)
  checkMeta(parsed.meta)
  checkCode(actor, null, parsed)
  if (
    !isUnreviewed(parsed.status) &&
    !canPublishPost(actor, { authorId: actor.id, status: 'draft' })
  ) {
    throw forbidden()
  }
  checkPublishTime(parsed.status, parsed.publishedAt)

  const queries = commonQueries(runtime.handle)
  await checkFeaturedImage(queries, parsed.featuredImageId)
  await checkParent(queries, runtime, {
    postType: parsed.type,
    postId: null,
    parentId: parsed.parentId,
  })

  const draft = await runtime.hooks.applyFilters('post:beforeSave', contentDraftOf(parsed), {
    postType: parsed.type,
    postId: null,
    status: parsed.status,
    actor,
    previous: null,
  })
  // A filter may have pointed the post at a different image, or given it another slug.
  await checkFeaturedImage(queries, draft.featuredImageId)
  checkSitePart(actor, { type: parsed.type, slug: draft.slug })
  checkSavedSection(actor, parsed.type, draft.contentAst)
  checkBlocks(runtime, draft.contentAst)
  await checkAddress(queries, runtime, {
    type: parsed.type,
    slug: draft.slug,
    parentId: parsed.parentId,
  })

  const now = new Date()
  const post: Post = {
    ...draft,
    id: newId(),
    type: parsed.type,
    status: parsed.status,
    authorId: actor.id,
    parentId: parsed.parentId,
    publishedAt: parsed.publishedAt,
    commentsEnabled: parsed.commentsEnabled,
    contentHtml: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  }
  post.contentHtml = await renderContent(runtime, post)

  const { schema } = queries
  try {
    await atomicWrite(runtime.handle, (db) => [
      db.insert(schema.posts).values(post),
      searchTextRow(db, schema, post),
      db.insert(schema.revisions).values(revisionFor(post, null, actor.id, null)),
      ...(post.status === 'published' ? [bumpTags(db, schema, postTags(post))] : []),
    ])
  } catch (error) {
    throw asSaveError(error)
  }

  fireEvents(context, post, null)
  return post
}

export async function updatePost(
  context: SaveContext,
  id: string,
  input: PostUpdateInput,
  message: string | null = null,
): Promise<Post> {
  const { runtime, actor } = context
  const queries = commonQueries(runtime.handle)
  const previous = await findPost(queries, id)
  if (!previous) throw notFound()
  if (actor) {
    if (!canReadPost(actor, previous)) throw notFound()
    if (!canEditPost(actor, previous)) throw forbidden()
  }
  checkSitePart(actor, previous)
  checkSavedSection(actor, previous.type, undefined)

  const patch = runtime.content.postSchemasFor(previous.type).update.parse(input)
  if (patch.version !== previous.version) throw versionConflict(previous.version)
  if (patch.meta) checkMeta(patch.meta)

  const status = patch.status ?? previous.status
  const publishedAt = patch.publishedAt === undefined ? previous.publishedAt : patch.publishedAt
  const statusChanged = status !== previous.status
  // Anything past review is a publishing decision, including archiving.
  if (actor && statusChanged && !isUnreviewed(status) && !canPublishPost(actor, previous)) {
    throw forbidden()
  }
  // Not rechecked when neither changed, so a scheduled post that is overdue can still be edited.
  if (statusChanged || patch.publishedAt !== undefined) checkPublishTime(status, publishedAt)

  const parentId = patch.parentId === undefined ? previous.parentId : patch.parentId
  if (patch.parentId !== undefined) {
    await checkParent(queries, runtime, { postType: previous.type, postId: id, parentId })
  }

  const merged = contentDraftOf({ ...previous, ...withoutUndefined(patch) } as PostContentDraft)
  checkCode(actor, previous, merged)
  const draft = await runtime.hooks.applyFilters('post:beforeSave', merged, {
    postType: previous.type,
    postId: id,
    status,
    actor,
    previous,
  })
  await checkFeaturedImage(queries, draft.featuredImageId)
  checkSitePart(actor, { type: previous.type, slug: draft.slug })
  checkSavedSection(actor, previous.type, draft.contentAst)
  checkBlocks(runtime, draft.contentAst)
  if (draft.slug !== previous.slug || parentId !== previous.parentId) {
    await checkAddress(queries, runtime, { type: previous.type, slug: draft.slug, parentId })
  }

  const post: Post = {
    ...previous,
    ...draft,
    status,
    publishedAt,
    parentId,
    commentsEnabled: patch.commentsEnabled ?? previous.commentsEnabled,
    version: previous.version + 1,
    updatedAt: new Date(),
  }
  post.contentHtml = await renderContent(runtime, post)

  const { schema } = queries
  const { id: _id, createdAt: _createdAt, authorId: _authorId, type: _type, ...changes } = post
  try {
    // The revision's unique (post, version) is what makes this safe. Two saves that read the same
    // version both try to write the next one, and the loser's whole batch fails. A version condition
    // on the update alone can't do that, because D1 can't act on a row count inside a batch.
    // Visitors only ever see published posts, so saving a draft leaves the cache alone. That matters,
    // because the editor saves often.
    const visible = previous.status === 'published' || post.status === 'published'
    const movesChildren =
      runtime.content.getPostType(previous.type)?.hierarchical === true &&
      (post.slug !== previous.slug || post.parentId !== previous.parentId)
    const tags = [
      ...(visible ? postTags(post, previous.slug) : []),
      // A parent's new address is every child's new address too, and children aren't tagged with
      // their parents, so every cached post and list goes. Even for a draft parent: its children
      // may be published, and their addresses run through it.
      ...(movesChildren ? [cacheTags.allPosts, cacheTags.postLists] : []),
    ]
    await atomicWrite(runtime.handle, (db) => [
      db
        .insert(schema.revisions)
        .values(revisionFor(post, previous.contentAst, actor?.id ?? null, message)),
      db.update(schema.posts).set(changes).where(eq(schema.posts.id, id)),
      searchTextRow(db, schema, post),
      ...(tags.length > 0 ? [bumpTags(db, schema, [...new Set(tags)])] : []),
    ])
  } catch (error) {
    throw asSaveError(error, previous.version + 1)
  }

  if (post.type === SAVED_SECTION_TYPE) await redrawSavedSectionUsers(runtime, post.id)
  fireEvents(context, post, previous)
  return post
}

const withoutUndefined = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>

export async function deletePost(context: SaveContext, id: string): Promise<void> {
  const { runtime, actor, waitUntil } = context
  const queries = commonQueries(runtime.handle)
  const post = await findPost(queries, id)
  if (!post) throw notFound()
  if (actor) {
    if (!canReadPost(actor, post)) throw notFound()
    if (!canDeletePost(actor, post)) throw forbidden()
  }
  if (post.type === SITE_PART_TYPE && actor && !can(actor.role, 'theme.manage')) throw forbidden()
  if (post.type === SAVED_SECTION_TYPE) {
    checkSavedSection(actor, post.type, undefined)
    // Deleting it would quietly take it off every page showing it.
    const users = await postsUsingSavedSection(queries, post.id)
    if (users.length > 0) {
      throw new ApiError(
        409,
        'saved_section_in_use',
        `${users.length === 1 ? 'A page shows' : `${users.length} pages show`} this saved section. Make each a copy there first.`,
        {
          posts: users
            .slice(0, 20)
            .map((user) => ({ id: user.id, type: user.type, title: user.title })),
        },
      )
    }
  }
  const { schema } = queries
  // Its children move up to the top level, so their addresses change, whatever its own status.
  const [child] = await queries.db
    .select({ id: schema.posts.id })
    .from(schema.posts)
    .where(eq(schema.posts.parentId, id))
    .limit(1)
  if (child) await checkOrphanedAddresses(queries, runtime, post)
  const tags = [
    ...(post.status === 'published' ? postTags(post) : []),
    ...(child ? [cacheTags.allPosts, cacheTags.postLists] : []),
  ]
  try {
    await atomicWrite(runtime.handle, (db) => [
      db.delete(schema.posts).where(eq(schema.posts.id, id)),
      ...(tags.length > 0 ? [bumpTags(db, schema, [...new Set(tags)])] : []),
    ])
  } catch (error) {
    // A top-level post took a child's slug after the check above.
    const violation = constraintViolation(error)
    if (violation?.kind === 'unique' && violation.target.includes('slug')) {
      throw new ApiError(
        409,
        'children_would_clash',
        'A post under this one would move to the top level, where another one has just taken its address. Rename or move it first.',
      )
    }
    throw error
  }
  runtime.hooks.deferAction('post:onDelete', { post, actor }, waitUntil ? { waitUntil } : {})
}

export async function getPost(runtime: Runtime, actor: Actor | null, id: string): Promise<Post> {
  const post = await findPost(commonQueries(runtime.handle), id)
  if (!post || !isReadable(actor, post)) throw notFound()
  return post
}

export async function getPostBySlug(
  runtime: Runtime,
  actor: Actor | null,
  lookup: { type: string; slug: string; parentId: string | null },
): Promise<Post> {
  const { db, schema } = commonQueries(runtime.handle)
  const [post] = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        eq(schema.posts.type, lookup.type),
        eq(schema.posts.slug, lookup.slug),
        lookup.parentId
          ? eq(schema.posts.parentId, lookup.parentId)
          : isNull(schema.posts.parentId),
      ),
    )
  if (!post || !isReadable(actor, post)) throw notFound()
  return post
}

export interface ListPostsOptions {
  type: string
  status?: PostStatus | undefined
  authorId?: string | undefined
  /** A term's id. Posts in its child terms count too, so a parent category lists everything below it. */
  termId?: string | undefined
  /** `published` lists only posts with a publication time. `updated` also includes drafts. */
  order: 'published' | 'updated'
  /** Matches titles containing this text, ignoring case. */
  search?: string | undefined
  limit: number
  cursor?: string | undefined
}

function listVisibility(
  { schema }: CommonQueries,
  actor: Actor | null,
  options: ListPostsOptions,
): SQL | undefined {
  const { status, authorId } = options
  const { posts } = schema
  const wantsOthersDrafts = status !== undefined && status !== 'published'

  if (!actor) {
    if (wantsOthersDrafts) throw new ApiError(401, 'unauthenticated', 'You need to sign in')
    return eq(posts.status, 'published')
  }
  if (can(actor.role, 'post.read.any')) return status ? eq(posts.status, status) : undefined
  if (status === 'published') return eq(posts.status, 'published')
  if (wantsOthersDrafts) {
    if (authorId && authorId !== actor.id) throw forbidden()
    return and(eq(posts.status, status), eq(posts.authorId, actor.id))
  }
  return or(eq(posts.status, 'published'), eq(posts.authorId, actor.id))
}

/**
 * Matches posts in a term or anything nested under it. A recursive query does this in one statement on
 * every engine, where collecting child ids first could exceed D1's limit on bound values. UNION rather
 * than UNION ALL, so bad data containing a loop still terminates.
 */
export const inTermTree = ({ schema }: CommonQueries, termId: string): SQL =>
  sql`${schema.posts.id} in (
    select "post_id" from "term_relationships" where "term_id" in (
      with recursive "term_tree"("id") as (
        select cast(${termId} as text)
        union
        select "terms"."id" from "terms"
        join "term_tree" on "terms"."parent_id" = "term_tree"."id"
      )
      select "id" from "term_tree"
    )
  )`

export async function listPosts(runtime: Runtime, actor: Actor | null, options: ListPostsOptions) {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const { posts } = schema
  const { type, authorId, termId, order, search, limit, cursor } = options
  const { users } = schema
  const pattern = search ? `%${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%` : undefined

  const orderColumn = order === 'published' ? posts.publishedAt : posts.updatedAt
  const after = cursor ? decodeCursor(cursor) : undefined
  const at = after ? new Date(after.at) : undefined

  const rows = await db
    .select({
      id: posts.id,
      type: posts.type,
      slug: posts.slug,
      title: posts.title,
      excerpt: posts.excerpt,
      status: posts.status,
      authorId: posts.authorId,
      // Bylines are public, and lists would otherwise need one lookup per row to show them.
      authorName: users.name,
      featuredImageId: posts.featuredImageId,
      parentId: posts.parentId,
      locale: posts.locale,
      direction: posts.direction,
      meta: posts.meta,
      commentsEnabled: posts.commentsEnabled,
      version: posts.version,
      publishedAt: posts.publishedAt,
      createdAt: posts.createdAt,
      updatedAt: posts.updatedAt,
    })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        eq(posts.type, type),
        listVisibility(queries, actor, options),
        authorId ? eq(posts.authorId, authorId) : undefined,
        pattern ? sql`lower(${posts.title}) like ${pattern} escape '\\'` : undefined,
        termId ? inTermTree(queries, termId) : undefined,
        // Without this, a null date would sort differently per engine and break the cursor.
        order === 'published' ? isNotNull(posts.publishedAt) : undefined,
        at && after
          ? or(lt(orderColumn, at), and(eq(orderColumn, at), lt(posts.id, after.id)))
          : undefined,
      ),
    )
    .orderBy(desc(orderColumn), desc(posts.id))
    .limit(limit + 1)

  const items = rows.slice(0, limit)
  const last = items.at(-1)
  const lastDate = last ? (order === 'published' ? last.publishedAt : last.updatedAt) : null
  return {
    items,
    nextCursor:
      rows.length > limit && last && lastDate
        ? encodeCursor({ at: lastDate.getTime(), id: last.id })
        : null,
  }
}

async function readablePostForHistory(runtime: Runtime, actor: Actor, id: string): Promise<Post> {
  const post = await findPost(commonQueries(runtime.handle), id)
  if (!post || !canReadPost(actor, post)) throw notFound()
  // History can hold wording that was never published, so reading it takes more than reading the post.
  if (!canEditPost(actor, post) && !can(actor.role, 'post.read.any')) throw forbidden()
  return post
}

export async function listRevisions(
  runtime: Runtime,
  actor: Actor,
  postId: string,
  options: { limit: number; before?: number | undefined },
) {
  await readablePostForHistory(runtime, actor, postId)
  const { db, schema } = commonQueries(runtime.handle)
  const { revisions } = schema
  const rows = await db
    .select({
      version: revisions.version,
      kind: revisions.kind,
      title: revisions.title,
      message: revisions.message,
      authorId: revisions.authorId,
      createdAt: revisions.createdAt,
    })
    .from(revisions)
    .where(
      and(
        eq(revisions.postId, postId),
        options.before === undefined ? undefined : lt(revisions.version, options.before),
      ),
    )
    .orderBy(desc(revisions.version))
    .limit(options.limit + 1)
  const items = rows.slice(0, options.limit)
  return {
    items,
    nextBefore: rows.length > options.limit ? (items.at(-1)?.version ?? null) : null,
  }
}

/** Rebuilds one version's document by replaying patches forward from the nearest snapshot before it. */
async function reconstructRevision(
  db: CommonDatabase,
  queries: CommonQueries,
  postId: string,
  version: number,
) {
  const { revisions } = queries.schema
  const [target] = await db
    .select()
    .from(revisions)
    .where(and(eq(revisions.postId, postId), eq(revisions.version, version)))
  if (!target) throw new ApiError(404, 'revision_not_found', 'Revision not found')
  if (target.kind === 'snapshot' && target.contentAst)
    return { target, contentAst: target.contentAst }

  const [snapshot] = await db
    .select({ version: revisions.version })
    .from(revisions)
    .where(
      and(
        eq(revisions.postId, postId),
        eq(revisions.kind, 'snapshot'),
        lte(revisions.version, version),
      ),
    )
    .orderBy(desc(revisions.version))
    .limit(1)
  const damaged = () =>
    new ApiError(
      409,
      'revision_unavailable',
      'This revision can no longer be rebuilt, because older history was removed',
    )
  if (!snapshot) throw damaged()

  const chain = await db
    .select({
      version: revisions.version,
      contentAst: revisions.contentAst,
      contentPatch: revisions.contentPatch,
    })
    .from(revisions)
    .where(
      and(
        eq(revisions.postId, postId),
        gte(revisions.version, snapshot.version),
        lte(revisions.version, version),
      ),
    )
    .orderBy(revisions.version)

  if (chain.length !== version - snapshot.version + 1) throw damaged()
  const [first, ...patches] = chain
  if (!first?.contentAst) throw damaged()
  let contentAst: AstDoc = first.contentAst
  for (const step of patches) {
    contentAst = applyJsonPatch(contentAst, (step.contentPatch ?? []) as JsonPatch)
  }
  return { target, contentAst }
}

export async function getRevision(runtime: Runtime, actor: Actor, postId: string, version: number) {
  await readablePostForHistory(runtime, actor, postId)
  const queries = commonQueries(runtime.handle)
  const { target, contentAst } = await reconstructRevision(queries.db, queries, postId, version)
  return {
    version: target.version,
    kind: target.kind,
    title: target.title,
    excerpt: target.excerpt,
    meta: target.meta,
    message: target.message,
    authorId: target.authorId,
    createdAt: target.createdAt,
    contentAst,
  }
}

/**
 * Restoring saves the old content as a new version, through the normal save flow. History stays
 * intact, filters and permissions all apply, and a restore can itself be undone.
 */
export async function restoreRevision(
  context: SaveContext,
  postId: string,
  revisionVersion: number,
  currentVersion: number,
): Promise<Post> {
  // Checked first, so someone without access can't learn which versions exist from the error.
  if (context.actor) await readablePostForHistory(context.runtime, context.actor, postId)
  const queries = commonQueries(context.runtime.handle)
  const { target, contentAst } = await reconstructRevision(
    queries.db,
    queries,
    postId,
    revisionVersion,
  )
  return updatePost(
    context,
    postId,
    {
      version: currentVersion,
      title: target.title,
      excerpt: target.excerpt,
      contentAst,
      meta: target.meta,
    },
    `Restored version ${revisionVersion}`,
  )
}
