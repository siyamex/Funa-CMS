import { commonQueries } from '@funa-cms/db/common'
import {
  can,
  canEditPost,
  editLockSchema,
  idSchema,
  PREVIEW_TOKEN,
  postCreateSchema,
  postDraftSchema,
  postStatusSchema,
  postTermsSchema,
  postTypeSchema,
  postUpdateSchema,
  previewLinkCreateSchema,
  slugSchema,
  textSchema,
} from '@funa-cms/shared'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import { cachedJson, cacheKey } from '../cache/respond'
import { cacheTags } from '../cache/tags'
import { ApiError } from '../errors'
import { type AppEnv, currentActor, requireActor } from '../middleware'
import { listPublicComments } from '../services/comments'
import {
  acquireLock,
  discardDraft,
  readDraft,
  readLock,
  releaseLock,
  saveDraft,
} from '../services/editing'
import { withPath, withPaths } from '../services/paths'
import {
  createPost,
  deletePost,
  getPost,
  getPostBySlug,
  getRevision,
  listPosts,
  listRevisions,
  restoreRevision,
  type SaveContext,
  updatePost,
} from '../services/posts'
import { createPreviewLink, deletePreviewLink, listPreviewLinks } from '../services/previews'
import { replacePostTerms, termsOfPost } from '../services/taxonomies'
import { reassignPost } from '../services/users'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

const idParam = z.object({ id: idSchema })
const revisionParam = z.object({ id: idSchema, version: z.coerce.number().int().positive() })
const previewLinkParam = z.object({ id: idSchema, token: z.string().regex(PREVIEW_TOKEN) })

const limitQuery = z.coerce.number().int().min(1).max(100).default(20)

const listQuery = z.object({
  type: postTypeSchema.default('post'),
  status: postStatusSchema.optional(),
  author: idSchema.optional(),
  term: idSchema.optional(),
  order: z.enum(['published', 'updated']).default('published'),
  search: textSchema.trim().min(1).max(100).optional(),
  limit: limitQuery,
  cursor: z.string().max(200).optional(),
})

const slugParam = z.object({ slug: slugSchema })
const slugQuery = z.object({
  type: postTypeSchema.default('post'),
  parent: idSchema.optional(),
})

const revisionsQuery = z.object({
  limit: limitQuery,
  before: z.coerce.number().int().positive().optional(),
})

const restoreBody = z.strictObject({ version: z.number().int().positive() })

const commentsQuery = z.object({ limit: limitQuery, cursor: z.string().max(200).optional() })

const saveContext = (c: Context<AppEnv>): SaveContext => ({
  runtime: c.get('runtime'),
  actor: currentActor(c),
  waitUntil: waitUntilFor(c),
})

export const postRoutes = new Hono<AppEnv>()
  .get('/', validate('query', listQuery), async (c) => {
    const { author, term, ...query } = c.req.valid('query')
    const { type, status, order, search, limit, cursor } = query
    return cachedJson(
      c,
      {
        key: cacheKey('posts.list', type, status, author, term, order, search, limit, cursor),
        tags: term ? [cacheTags.postLists, cacheTags.terms] : [cacheTags.postLists],
      },
      async () => {
        const runtime = c.get('runtime')
        const page = await listPosts(runtime, c.get('actor'), {
          ...query,
          authorId: author,
          termId: term,
        })
        return { ...page, items: await withPaths(runtime, page.items) }
      },
    )
  })
  .post('/', requireActor, validate('json', postCreateSchema), async (c) =>
    c.json(
      await withPath(c.get('runtime'), await createPost(saveContext(c), c.req.valid('json'))),
      201,
    ),
  )
  .get('/by-slug/:slug', validate('param', slugParam), validate('query', slugQuery), async (c) => {
    const { type, parent } = c.req.valid('query')
    const { slug } = c.req.valid('param')
    return cachedJson(
      c,
      {
        key: cacheKey('posts.slug', type, parent, slug),
        tags: [cacheTags.postSlug(type, slug), cacheTags.allPosts],
      },
      async () =>
        withPath(
          c.get('runtime'),
          await getPostBySlug(c.get('runtime'), c.get('actor'), {
            type,
            slug,
            parentId: parent ?? null,
          }),
        ),
    )
  })
  .get('/:id', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param')
    return cachedJson(
      c,
      { key: cacheKey('posts.id', id), tags: [cacheTags.post(id), cacheTags.allPosts] },
      async () => withPath(c.get('runtime'), await getPost(c.get('runtime'), c.get('actor'), id)),
    )
  })
  .patch(
    '/:id',
    requireActor,
    validate('param', idParam),
    validate('json', postUpdateSchema),
    async (c) =>
      c.json(
        await withPath(
          c.get('runtime'),
          await updatePost(saveContext(c), c.req.valid('param').id, c.req.valid('json')),
        ),
      ),
  )
  .delete('/:id', requireActor, validate('param', idParam), async (c) => {
    await deletePost(saveContext(c), c.req.valid('param').id)
    return c.body(null, 204)
  })
  .put(
    '/:id/author',
    requireActor,
    validate('param', idParam),
    validate('json', z.strictObject({ authorId: idSchema })),
    async (c) => {
      const runtime = c.get('runtime')
      const actor = currentActor(c)
      // Read first, so a post this user can't see looks absent rather than forbidden.
      const post = await getPost(runtime, actor, c.req.valid('param').id)
      if (!can(actor.role, 'post.edit.any')) {
        throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
      }
      await reassignPost(runtime, post.id, c.req.valid('json').authorId)
      return c.json(await withPath(runtime, await getPost(runtime, actor, post.id)))
    },
  )
  .get('/:id/terms', validate('param', idParam), async (c) => {
    const runtime = c.get('runtime')
    const { id } = c.req.valid('param')
    return cachedJson(
      c,
      {
        key: cacheKey('posts.terms', id),
        tags: [cacheTags.post(id), cacheTags.allPosts, cacheTags.terms],
      },
      async () => {
        const post = await getPost(runtime, c.get('actor'), id)
        return { items: await termsOfPost(commonQueries(runtime.handle), post.id) }
      },
    )
  })
  .put(
    '/:id/terms',
    requireActor,
    validate('param', idParam),
    validate('json', postTermsSchema),
    async (c) => {
      const runtime = c.get('runtime')
      const actor = currentActor(c)
      const post = await getPost(runtime, actor, c.req.valid('param').id)
      if (!can(actor.role, 'taxonomy.assign') || !canEditPost(actor, post)) {
        throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
      }
      const items = await replacePostTerms(runtime, post, c.req.valid('json').termIds)
      return c.json({ items })
    },
  )
  .get('/:id/comments', validate('param', idParam), validate('query', commentsQuery), async (c) => {
    const runtime = c.get('runtime')
    const { id } = c.req.valid('param')
    const query = c.req.valid('query')
    return cachedJson(
      c,
      {
        key: cacheKey('posts.comments', id, query.limit, query.cursor),
        tags: [cacheTags.post(id), cacheTags.allPosts, cacheTags.comments(id)],
      },
      async () => {
        // Throws for a post this visitor can't read, so a draft's comments stay hidden with it.
        const post = await getPost(runtime, c.get('actor'), id)
        return listPublicComments(runtime, post.id, query)
      },
    )
  })
  .get(
    '/:id/revisions',
    requireActor,
    validate('param', idParam),
    validate('query', revisionsQuery),
    async (c) =>
      c.json(
        await listRevisions(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').id,
          c.req.valid('query'),
        ),
      ),
  )
  .get('/:id/revisions/:version', requireActor, validate('param', revisionParam), async (c) => {
    const { id, version } = c.req.valid('param')
    return c.json(await getRevision(c.get('runtime'), currentActor(c), id, version))
  })
  .post(
    '/:id/revisions/:version/restore',
    requireActor,
    validate('param', revisionParam),
    validate('json', restoreBody),
    async (c) => {
      const { id, version } = c.req.valid('param')
      const restored = await restoreRevision(
        saveContext(c),
        id,
        version,
        c.req.valid('json').version,
      )
      return c.json(await withPath(c.get('runtime'), restored))
    },
  )
  // Unpublished changes to a live page, kept apart so visitors keep seeing it as published.
  .get('/:id/draft', requireActor, validate('param', idParam), async (c) =>
    c.json({ draft: await readDraft(c.get('runtime'), currentActor(c), c.req.valid('param').id) }),
  )
  .put(
    '/:id/draft',
    requireActor,
    validate('param', idParam),
    validate('json', postDraftSchema),
    async (c) =>
      c.json(
        await saveDraft(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  )
  .delete('/:id/draft', requireActor, validate('param', idParam), async (c) => {
    await discardDraft(c.get('runtime'), currentActor(c), c.req.valid('param').id)
    return c.body(null, 204)
  })
  // Who is editing the page now: taken while the editor is open, renewed, and let go on leaving.
  .get('/:id/lock', requireActor, validate('param', idParam), async (c) =>
    c.json({ lock: await readLock(c.get('runtime'), currentActor(c), c.req.valid('param').id) }),
  )
  .post(
    '/:id/lock',
    requireActor,
    validate('param', idParam),
    validate('json', editLockSchema),
    async (c) =>
      c.json(
        await acquireLock(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  )
  .delete('/:id/lock', requireActor, validate('param', idParam), async (c) => {
    await releaseLock(c.get('runtime'), currentActor(c), c.req.valid('param').id)
    return c.body(null, 204)
  })
  // Private links to a post as it stands, for showing a draft to someone who can't sign in.
  .get('/:id/preview-links', requireActor, validate('param', idParam), async (c) =>
    c.json({
      items: await listPreviewLinks(c.get('runtime'), currentActor(c), c.req.valid('param').id),
    }),
  )
  .post(
    '/:id/preview-links',
    requireActor,
    validate('param', idParam),
    validate('json', previewLinkCreateSchema),
    async (c) =>
      c.json(
        await createPreviewLink(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
        201,
      ),
  )
  .delete(
    '/:id/preview-links/:token',
    requireActor,
    validate('param', previewLinkParam),
    async (c) => {
      const { id, token } = c.req.valid('param')
      await deletePreviewLink(c.get('runtime'), currentActor(c), id, token)
      return c.body(null, 204)
    },
  )
