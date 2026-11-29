import { commonQueries } from '@funa-cms/db/common'
import {
  commentCreateSchema,
  commentStatusSchema,
  commentUpdateSchema,
  idSchema,
} from '@funa-cms/shared'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import { CLIENT_IP_HEADER } from '../client-ip'
import { ApiError } from '../errors'
import { type AppEnv, requireCapability } from '../middleware'
import {
  countComments,
  createComment,
  deleteComment,
  listCommentsForModeration,
  updateComment,
} from '../services/comments'
import { publishedPostPath } from '../services/site'
import { commentPageOf } from '../services/site-comments'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

const idParam = z.object({ id: idSchema })
const queueQuery = z.object({
  status: commentStatusSchema.default('pending'),
  post: idSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
})

const requestContext = (c: Context<AppEnv>) => {
  const user = c.get('user')
  return {
    runtime: c.get('runtime'),
    actor: c.get('actor'),
    user: user ? { name: user.name, email: user.email } : null,
    // Set by the platform entry, which overwrites anything the client sent.
    ipAddress: c.req.header(CLIENT_IP_HEADER) ?? null,
    userAgent: c.req.header('user-agent') ?? null,
    waitUntil: waitUntilFor(c),
  }
}

/** The form's fields, as `<input name>`s. Anything else is ignored. */
const FORM_FIELDS = [
  'postId',
  'parentId',
  'content',
  'authorName',
  'authorEmail',
  'authorUrl',
  'website',
] as const

/**
 * Where to send a reader after posting from the website's form: back to the post, with what happened
 * in the query string for the theme to show, and the fragment pointing at their comment or the form.
 */
async function afterPosting(
  c: Context<AppEnv>,
  path: string,
  outcome:
    | { status: 'approved'; id: string }
    | { status: 'pending' }
    | { error: string; parentId: string | null },
): Promise<Response> {
  const query = new URLSearchParams()
  let fragment = 'respond'
  if ('error' in outcome) {
    query.set('comment_error', outcome.error)
    if (outcome.parentId) query.set('replyto', outcome.parentId)
  } else if (outcome.status === 'approved') {
    const page = await commentPageOf(commonQueries(c.get('runtime').handle), outcome.id)
    if (page > 1) query.set('cpage', String(page))
    query.set('comment', 'approved')
    fragment = `comment-${outcome.id}`
  } else {
    query.set('comment', 'pending')
  }
  const location = `${path}?${query}#${fragment}`
  // The form's script asks for JSON, so it can show a problem without leaving the page and losing
  // what was typed. It goes to `location` itself on success.
  if (c.req.header('accept')?.includes('application/json')) return c.json({ location })
  // 303, so reloading the page afterwards doesn't post the comment again.
  return c.redirect(location, 303)
}

export const commentRoutes = new Hono<AppEnv>()
  .post('/', validate('json', commentCreateSchema), async (c) =>
    c.json(await createComment(requestContext(c), c.req.valid('json')), 201),
  )
  // For the website's comment form, which works without JavaScript: a plain form post in, a redirect
  // back to the post out. The CSRF check on /api/* covers it, like any other form post.
  .post('/form', async (c) => {
    const body = await c.req.parseBody()
    const fields: Record<string, string> = {}
    for (const name of FORM_FIELDS) {
      const value = body[name]
      // Files and repeated fields aren't part of the form, so they're dropped.
      if (typeof value === 'string' && value !== '') fields[name] = value
    }
    const postId = fields['postId'] ?? ''
    const path = idSchema.safeParse(postId).success
      ? await publishedPostPath(c.get('runtime'), postId)
      : null
    if (!path) throw new ApiError(404, 'post_not_found', 'Post not found')

    const parsed = commentCreateSchema.safeParse({
      ...fields,
      parentId: fields['parentId'] ?? null,
    })
    const parentId = idSchema.safeParse(fields['parentId']).success
      ? (fields['parentId'] as string)
      : null
    if (!parsed.success) return afterPosting(c, path, { error: 'invalid_comment', parentId })
    try {
      const created = await createComment(requestContext(c), parsed.data)
      return afterPosting(
        c,
        path,
        created.status === 'approved'
          ? { status: 'approved', id: created.id }
          : { status: 'pending' },
      )
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        return afterPosting(c, path, { error: error.code, parentId })
      }
      throw error
    }
  })
  .get('/', requireCapability('comment.moderate'), validate('query', queueQuery), async (c) => {
    const { post, ...query } = c.req.valid('query')
    return c.json(await listCommentsForModeration(c.get('runtime'), { ...query, postId: post }))
  })
  .get(
    '/counts',
    requireCapability('comment.moderate'),
    validate('query', z.object({ post: idSchema.optional() })),
    async (c) => c.json(await countComments(c.get('runtime'), c.req.valid('query').post)),
  )
  .patch(
    '/:id',
    requireCapability('comment.moderate'),
    validate('param', idParam),
    validate('json', commentUpdateSchema),
    async (c) =>
      c.json(await updateComment(requestContext(c), c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/:id', requireCapability('comment.moderate'), validate('param', idParam), async (c) => {
    await deleteComment(c.get('runtime'), c.req.valid('param').id)
    return c.body(null, 204)
  })
