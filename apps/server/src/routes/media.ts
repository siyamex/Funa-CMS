import {
  idSchema,
  mediaListQuerySchema,
  mediaUpdateSchema,
  mediaUploadFieldsSchema,
} from '@funa-cms/shared'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { ApiError, zodIssues } from '../errors'
import { type AppEnv, currentActor, requireActor, requireCapability } from '../middleware'
import {
  canBrowseLibrary,
  deleteMedia,
  getMedia,
  listMedia,
  updateMedia,
  uploadMedia,
} from '../services/media'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

const idParam = z.object({ id: idSchema })
const UPLOAD_FIELDS = new Set(['file', 'altText', 'caption'])

const requireLibraryAccess = createMiddleware<AppEnv>(async (c, next) => {
  if (!canBrowseLibrary(currentActor(c))) {
    throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
  }
  await next()
})

const mediaContext = (c: Context<AppEnv>) => ({
  runtime: c.get('runtime'),
  actor: currentActor(c),
  waitUntil: waitUntilFor(c),
})

const badUpload = (code: string, message: string) => new ApiError(400, code, message)

/** Reads `multipart/form-data` with exactly one `file` and, optionally, `altText` and `caption`. */
async function readUpload(c: Context<AppEnv>) {
  const type = c.req.header('content-type') ?? ''
  if (!/^multipart\/form-data\s*;/i.test(type)) {
    throw new ApiError(415, 'expected_multipart', 'Send the file as multipart/form-data')
  }
  let body: Record<string, string | File | (string | File)[]>
  try {
    body = await c.req.parseBody({ all: true })
  } catch {
    throw badUpload('invalid_multipart', 'The upload could not be read')
  }

  for (const name of Object.keys(body)) {
    if (!UPLOAD_FIELDS.has(name)) throw badUpload('unknown_field', `Unexpected field "${name}"`)
  }
  const file = body['file']
  if (Array.isArray(file)) throw badUpload('one_file_only', 'Upload one file at a time')
  if (!(file instanceof File)) throw badUpload('file_required', 'Attach a file in the "file" field')

  const text = (name: 'altText' | 'caption') => {
    const value = body[name]
    if (value === undefined) return undefined
    if (typeof value !== 'string') throw badUpload('invalid_field', `"${name}" must be text`)
    return value
  }
  const fields = mediaUploadFieldsSchema.safeParse({
    altText: text('altText'),
    caption: text('caption'),
  })
  if (!fields.success) {
    throw new ApiError(400, 'invalid_request', 'The request is not valid', zodIssues(fields.error))
  }
  return { file, fields: fields.data }
}

export const mediaRoutes = new Hono<AppEnv>()
  .get(
    '/',
    requireActor,
    requireLibraryAccess,
    validate('query', mediaListQuerySchema),
    async (c) => c.json(await listMedia(c.get('runtime'), currentActor(c), c.req.valid('query'))),
  )
  .post('/', requireCapability('media.upload'), async (c) => {
    const { file, fields } = await readUpload(c)
    return c.json(await uploadMedia(mediaContext(c), file, fields), 201)
  })
  .get('/:id', requireActor, requireLibraryAccess, validate('param', idParam), async (c) =>
    c.json(await getMedia(c.get('runtime'), c.req.valid('param').id)),
  )
  .patch(
    '/:id',
    requireActor,
    validate('param', idParam),
    validate('json', mediaUpdateSchema),
    async (c) =>
      c.json(await updateMedia(mediaContext(c), c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/:id', requireActor, validate('param', idParam), async (c) => {
    await deleteMedia(mediaContext(c), c.req.valid('param').id)
    return c.body(null, 204)
  })
