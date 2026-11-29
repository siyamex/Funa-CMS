import { can, idSchema, roleSchema, textSchema } from '@funa-cms/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../auth'
import { cachedJson, cacheKey } from '../cache/respond'
import { cacheTags } from '../cache/tags'
import { ApiError } from '../errors'
import { type AppEnv, currentActor, requireActor, requireCapability } from '../middleware'
import {
  createUser,
  deleteUser,
  getAuthor,
  getUser,
  listUsers,
  resetPassword,
  sendPasswordLinkTo,
  updateUser,
} from '../services/users'
import { validate } from '../validation'

const idParam = z.object({ id: idSchema })
const password = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH)

const listQuery = z.object({
  role: roleSchema.optional(),
  search: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: idSchema.optional(),
})

const createBody = z.strictObject({
  name: textSchema.trim().min(1).max(100),
  email: z.email().max(254),
  // Left out, the person is emailed an invitation to choose their own.
  password: password.optional(),
  role: roleSchema,
})

const updateBody = z
  .strictObject({
    name: textSchema.trim().min(1).max(100),
    role: roleSchema,
    banned: z.boolean(),
    banReason: textSchema.trim().max(500).nullable(),
  })
  .partial()

const deleteQuery = z.object({ reassignTo: idSchema.optional() })

export const userRoutes = new Hono<AppEnv>()
  .get('/', requireCapability('user.read'), validate('query', listQuery), async (c) =>
    c.json(await listUsers(c.get('runtime'), c.req.valid('query'))),
  )
  .post('/', requireCapability('user.manage'), validate('json', createBody), async (c) =>
    c.json(await createUser(c.get('runtime'), c.req.valid('json')), 201),
  )
  .get('/:id', requireActor, validate('param', idParam), async (c) => {
    const actor = currentActor(c)
    const { id } = c.req.valid('param')
    // Everyone may see their own record. Seeing others' takes `user.read`.
    if (id !== actor.id && !can(actor.role, 'user.read')) {
      throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
    }
    return c.json(await getUser(c.get('runtime'), id))
  })
  .patch(
    '/:id',
    requireCapability('user.manage'),
    validate('param', idParam),
    validate('json', updateBody),
    async (c) =>
      c.json(
        await updateUser(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  )
  .post(
    '/:id/password',
    requireCapability('user.manage'),
    validate('param', idParam),
    validate('json', z.strictObject({ password })),
    async (c) => {
      await resetPassword(c.get('runtime'), c.req.valid('param').id, c.req.valid('json').password)
      return c.body(null, 204)
    },
  )
  // A link to choose a password, by email: an invitation, or a reset for someone who's forgotten.
  .post(
    '/:id/password-link',
    requireCapability('user.manage'),
    validate('param', idParam),
    async (c) => {
      await sendPasswordLinkTo(c.get('runtime'), c.req.valid('param').id)
      return c.body(null, 204)
    },
  )
  .delete(
    '/:id',
    requireCapability('user.manage'),
    validate('param', idParam),
    validate('query', deleteQuery),
    async (c) => {
      await deleteUser(
        c.get('runtime'),
        currentActor(c),
        c.req.valid('param').id,
        c.req.valid('query').reassignTo,
      )
      return c.body(null, 204)
    },
  )

// The byline depends on who has published, so post changes clear it too.
export const authorRoutes = new Hono<AppEnv>().get('/:id', validate('param', idParam), (c) => {
  const { id } = c.req.valid('param')
  return cachedJson(
    c,
    { key: cacheKey('authors.one', id), tags: [cacheTags.user(id), cacheTags.postLists] },
    () => getAuthor(c.get('runtime'), id),
  )
})
