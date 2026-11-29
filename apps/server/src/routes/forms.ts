import { commonQueries } from '@funa-cms/db/common'
import {
  FORM_ID,
  FORM_ID_FIELD,
  FORM_TRAP_FIELD,
  formSubmissionStatuses,
  idSchema,
  settingsDefaults,
  settingsSchemas,
} from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { CLIENT_IP_HEADER } from '../client-ip'
import { ApiError } from '../errors'
import { type AppEnv, requireCapability } from '../middleware'
import {
  deleteSubmission,
  exportForm,
  getSubmission,
  listForms,
  listSubmissions,
  setSubmissionStatus,
  submissionFile,
  submitForm,
} from '../services/forms'
import { readSite } from '../services/site'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

/** The form's own hidden fields, which aren't answers. */
const FORM_FIELD = FORM_ID_FIELD
const TRAP_FIELD = FORM_TRAP_FIELD

/**
 * Where to send a reader after a plain form post: back to the page it came from, if it's one of the
 * site's, at the form's message: its "sent" note, or its "something went wrong" one.
 */
async function backTo(c: Context<AppEnv>, formId: string, outcome: 'sent' | 'failed') {
  const runtime = c.get('runtime')
  const { general } = await readSite(commonQueries(runtime.handle))
  const allowed = new Set([...runtime.config.trustedOrigins, new URL(general.url).origin])
  let path = '/'
  try {
    const referer = new URL(c.req.header('referer') ?? '')
    if (allowed.has(referer.origin)) path = `${referer.pathname}${referer.search}`
  } catch {
    // No referer, or not an address: the front page.
  }
  const target = FORM_ID.test(formId) ? `${path}#of-form-${formId}-${outcome}` : path
  // 303, so reloading the page afterwards doesn't send the form again.
  return c.redirect(target, 303)
}

const wantsJson = (c: Context<AppEnv>) =>
  c.req.header('accept')?.includes('application/json') ?? false

const submissionParam = z.object({ id: idSchema })
const fileParam = z.object({ id: idSchema, fileId: idSchema })
const formParam = z.object({ formId: z.string().regex(FORM_ID) })
const listQuery = z.object({
  form: z.string().regex(FORM_ID).optional(),
  status: z.enum(formSubmissionStatuses).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(200).optional(),
})
const statusBody = z.strictObject({ status: z.enum(formSubmissionStatuses) })

export const formRoutes = new Hono<AppEnv>()
  // The website's forms post here, as a plain form or from the site's script asking for JSON. The
  // CSRF check on /api/* means only the site's own pages can.
  .post('/submit', async (c) => {
    const body = await c.req.parseBody({ all: true })
    const one = (value: unknown) =>
      typeof value === 'string'
        ? value
        : Array.isArray(value) && typeof value[0] === 'string'
          ? value[0]
          : ''
    const formId = one(body[FORM_FIELD])
    const values = new Map<string, string[]>()
    const files: { field: string; file: File }[] = []
    for (const [name, raw] of Object.entries(body)) {
      if (name === FORM_FIELD || name === TRAP_FIELD) continue
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (typeof value === 'string') values.set(name, [...(values.get(name) ?? []), value])
        // A file input left empty still sends a part: no bytes, and no name, or not even that. An
        // empty file is nothing to keep, so either way it's no file at all.
        else if (value instanceof Blob && value.size > 0) {
          const fileName = 'name' in value && typeof value.name === 'string' ? value.name : ''
          files.push({ field: name, file: new File([value], fileName, { type: value.type }) })
        }
      }
    }
    try {
      const { id, form } = await submitForm(
        {
          runtime: c.get('runtime'),
          ipAddress: c.req.header(CLIENT_IP_HEADER) ?? null,
          waitUntil: waitUntilFor(c),
        },
        { formId, trap: one(body[TRAP_FIELD]), values, files },
      )
      if (wantsJson(c)) return c.json({ id, message: form.successMessage }, 201)
      return backTo(c, formId, 'sent')
    } catch (error) {
      if (wantsJson(c) || !(error instanceof ApiError) || error.status >= 500) throw error
      return backTo(c, formId, 'failed')
    }
  })
  .get('/', requireCapability('form.manage'), async (c) => {
    const runtime = c.get('runtime')
    const { db, schema } = commonQueries(runtime.handle)
    const [row] = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, 'forms.notify'))
    const notify = settingsSchemas['forms.notify'].safeParse(row?.value)
    return c.json({
      items: await listForms(runtime),
      /** Whether the server can send email notices at all, so the admin can say why none come. */
      mailConfigured: runtime.config.mail !== null,
      notify: notify.success ? notify.data : settingsDefaults['forms.notify'],
    })
  })
  .get(
    '/submissions',
    requireCapability('form.manage'),
    validate('query', listQuery),
    async (c) => {
      const { form, status, limit, cursor } = c.req.valid('query')
      return c.json(
        await listSubmissions(c.get('runtime'), { formId: form, status, limit, cursor }),
      )
    },
  )
  .get(
    '/submissions/:id',
    requireCapability('form.manage'),
    validate('param', submissionParam),
    async (c) => c.json(await getSubmission(c.get('runtime'), c.req.valid('param').id)),
  )
  .patch(
    '/submissions/:id',
    requireCapability('form.manage'),
    validate('param', submissionParam),
    validate('json', statusBody),
    async (c) =>
      c.json(
        await setSubmissionStatus(
          c.get('runtime'),
          c.req.valid('param').id,
          c.req.valid('json').status,
        ),
      ),
  )
  .delete(
    '/submissions/:id',
    requireCapability('form.manage'),
    validate('param', submissionParam),
    async (c) => {
      await deleteSubmission(c.get('runtime'), c.req.valid('param').id)
      return c.body(null, 204)
    },
  )
  // A file someone sent: only ever a download, never shown in the page, and never kept by a cache.
  .get(
    '/submissions/:id/files/:fileId',
    requireCapability('form.manage'),
    validate('param', fileParam),
    async (c) => {
      const { id, fileId } = c.req.valid('param')
      const { file, object } = await submissionFile(c.get('runtime'), id, fileId)
      return new Response(object.body, {
        headers: {
          'content-type': file.mimeType,
          'content-length': String(file.size),
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
        },
      })
    },
  )
  .get(
    '/:formId/export',
    requireCapability('form.manage'),
    validate('param', formParam),
    async (c) => {
      const { formId } = c.req.valid('param')
      return new Response(await exportForm(c.get('runtime'), formId), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="form-${formId}.csv"`,
          'cache-control': 'private, no-store',
        },
      })
    },
  )
