import type { FormFile, FormSubmission, Post } from '@funa-cms/db'
import { atomicWrite, type CommonQueries, commonQueries } from '@funa-cms/db/common'
import {
  checkSubmission,
  FORM_ID,
  type FormAnswer,
  type FormDefinition,
  type FormSubmissionStatus,
  formFileTypes,
  formsIn,
  MAX_FORM_FILE_BYTES,
  newId,
  type SentFile,
  settingsDefaults,
  settingsSchemas,
} from '@funa-cms/shared'
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { ApiError } from '../errors'
import { sniffUpload } from '../media/sniff'
import type { Runtime } from '../runtime'
import { decodeCursor, encodeCursor } from './cursor'
import { mailer } from './mail'
import { consumeRateLimit } from './rate-limit'

/** Ten a quarter of an hour from one address is far more than a person sends, and slows a flood. */
const FORM_RATE_LIMIT = { windowMs: 15 * 60_000, max: 10 }
/** A CSV export's limit, far past any real form's. */
const MAX_EXPORT = 10_000

const EXTENSIONS: Record<(typeof formFileTypes)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
}

const formNotFound = () =>
  new ApiError(404, 'form_not_found', 'This form isn’t on the site any more.')

/**
 * A form on the site, by its id, as published: the post it's in must be published, or be a saved
 * section, which shows wherever it's used. A form copied by hand into two posts keeps the newest one's.
 */
export async function findForm(
  queries: CommonQueries,
  formId: string,
): Promise<{ form: FormDefinition; post: Post } | null> {
  if (!FORM_ID.test(formId)) return null
  const { db, schema } = queries
  const candidates = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        // A saved section's form is shown, and answered, only while the section is published.
        eq(schema.posts.status, 'published'),
        sql`cast(${schema.posts.contentAst} as text) like ${`%${formId}%`}`,
      ),
    )
    .orderBy(desc(schema.posts.updatedAt))
  for (const post of candidates) {
    const form = formsIn(post.contentAst.content).find((each) => each.id === formId)
    if (form) return { form, post }
  }
  return null
}

/** A file's name as sent, for showing: no folders, no control characters, a sensible length. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target here.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g

const cleanName = (name: unknown) =>
  typeof name !== 'string'
    ? 'file'
    : (name.split(/[\\/]/).pop() ?? '').replace(CONTROL_CHARACTERS, '').trim().slice(0, 200) ||
      'file'

const randomHex = () =>
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

export interface FormSubmitInput {
  formId: string
  /** The hidden field a person never fills in. */
  trap: string
  values: ReadonlyMap<string, string[]>
  files: readonly { field: string; file: File }[]
}

export interface FormSubmitContext {
  runtime: Runtime
  ipAddress: string | null
  waitUntil?: ((work: Promise<unknown>) => void) | undefined
}

/**
 * Takes what was sent with a form: checks it against the published form, keeps it and any files, and
 * sends a notice. A bot that fills in the trap gets the same answer as a person, and nothing's kept.
 */
export async function submitForm(
  context: FormSubmitContext,
  input: FormSubmitInput,
): Promise<{ id: string; form: FormDefinition }> {
  const { runtime, ipAddress, waitUntil } = context
  const queries = commonQueries(runtime.handle)
  if (!FORM_ID.test(input.formId)) throw formNotFound()
  // Before any other work, so a flood costs as little as possible.
  await consumeRateLimit(queries, `form:${ipAddress ?? 'unknown'}`, FORM_RATE_LIMIT)
  const found = await findForm(queries, input.formId)
  if (!found) throw formNotFound()
  const { form, post } = found
  if (input.trap.trim() !== '') return { id: newId(), form }

  // Each file's type, from its bytes, not its name. A file too large isn't read at all.
  const read = await Promise.all(
    input.files.map(async ({ field, file }) => {
      const bytes =
        file.size <= MAX_FORM_FILE_BYTES ? new Uint8Array(await file.arrayBuffer()) : null
      return {
        field,
        name: cleanName(file.name),
        size: file.size,
        bytes,
        type: bytes ? sniffUpload(bytes) : null,
      }
    }),
  )
  const sent: SentFile[] = read.map(({ field, name, size, type }) => ({ field, name, size, type }))
  const { answers, errors } = checkSubmission(form, input.values, sent)
  const storage = runtime.media.storage
  const keptFiles = read.filter(
    (file) =>
      file.bytes !== null &&
      file.type !== null &&
      (formFileTypes as readonly string[]).includes(file.type) &&
      form.fields.some((field) => field.name === file.field && field.kind === 'file') &&
      !errors[file.field],
  )
  if (keptFiles.length > 0 && !storage) {
    for (const file of keptFiles) errors[file.field] = 'Files can’t be received right now.'
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'invalid_submission', 'Some answers need another look.', { errors })
  }

  const id = newId()
  const now = new Date()
  const month = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const files: FormFile[] = []
  try {
    for (const file of keptFiles) {
      const type = file.type as (typeof formFileTypes)[number]
      const storageKey = `forms/${month}/${id}/${randomHex()}.${EXTENSIONS[type]}`
      await storage?.put(storageKey, file.bytes as Uint8Array<ArrayBuffer>, type)
      files.push({
        id: newId(),
        submissionId: id,
        field: file.field,
        name: file.name,
        mimeType: type,
        size: file.size,
        storageKey,
        createdAt: now,
      })
    }
    const { schema } = queries
    await atomicWrite(runtime.handle, (db) => [
      db.insert(schema.formSubmissions).values({
        id,
        formId: form.id,
        formName: form.name,
        postId: post.id,
        data: answers,
        status: 'new',
        ipAddress,
        createdAt: now,
      }),
      ...files.map((file) => db.insert(schema.formFiles).values(file)),
    ])
  } catch (error) {
    // Nothing half-kept: files stored before a failure go too.
    if (files.length > 0)
      await storage?.delete(files.map((file) => file.storageKey)).catch(() => {})
    throw error
  }

  const notice = notify(runtime, form, answers, id)
  if (waitUntil) waitUntil(notice)
  else await notice
  return { id, form }
}

/** Sends the site's chosen address a notice, if it chose one and the server can send email. */
async function notify(
  runtime: Runtime,
  form: FormDefinition,
  answers: readonly FormAnswer[],
  id: string,
): Promise<void> {
  const send = mailer(runtime.config)
  if (!send) return
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'forms.notify'))
  const parsed = settingsSchemas['forms.notify'].safeParse(row?.value)
  const to = (parsed.success ? parsed.data : settingsDefaults['forms.notify']).email
  if (!to) return
  const lines = answers.map(
    (answer) =>
      `${answer.label}:\n${Array.isArray(answer.value) ? answer.value.join(', ') : answer.value}`,
  )
  const replyTo = answers.find((answer) => answer.kind === 'email')?.value
  const result = await send({
    to,
    subject: `New message from “${form.name}”`,
    text: `${lines.join('\n\n')}\n\nSee it, and any files sent with it, in the admin:\n${runtime.config.baseUrl}/admin/forms?submission=${id}\n`,
    ...(typeof replyTo === 'string' ? { replyTo } : {}),
  })
  if (!result.sent) console.error(`[forms] The notice for ${id} wasn't sent: ${result.error}`)
}

// ---------------------------------------------------------------------------------------------------
// The inbox
// ---------------------------------------------------------------------------------------------------

export interface FormSummary {
  formId: string
  name: string
  total: number
  unread: number
  latestAt: Date
}

/** Every form that's been sent anything, newest first, with how many are new. Spam isn't counted. */
export async function listForms(runtime: Runtime): Promise<FormSummary[]> {
  const { db, schema } = commonQueries(runtime.handle)
  const { formSubmissions: table } = schema
  const rows = await db
    .select({
      formId: table.formId,
      name: table.formName,
      total: sql<number>`count(*)`,
      unread: sql<number>`sum(case when ${table.status} = 'new' then 1 else 0 end)`,
      latest: sql<number | string | Date>`max(${table.createdAt})`,
    })
    .from(table)
    .where(sql`${table.status} <> 'spam'`)
    .groupBy(table.formId, table.formName)
  const byForm = new Map<string, FormSummary>()
  for (const row of rows) {
    // Drivers differ in what an aggregate of a date column comes back as.
    const latestAt = new Date(row.latest as string | number | Date)
    const before = byForm.get(row.formId)
    const total = Number(row.total) + (before?.total ?? 0)
    const unread = Number(row.unread ?? 0) + (before?.unread ?? 0)
    // A form renamed since keeps its newest name.
    const newer = !before || latestAt > before.latestAt
    byForm.set(row.formId, {
      formId: row.formId,
      name: newer ? row.name : before.name,
      total,
      unread,
      latestAt: newer ? latestAt : before.latestAt,
    })
  }
  return [...byForm.values()].sort((a, b) => b.latestAt.getTime() - a.latestAt.getTime())
}

export interface SubmissionView extends Omit<FormSubmission, 'data'> {
  answers: FormAnswer[]
  files: { id: string; field: string; name: string; mimeType: string; size: number }[]
}

const answersOf = (data: unknown): FormAnswer[] =>
  Array.isArray(data) ? (data as FormAnswer[]) : []

async function withFiles(
  queries: CommonQueries,
  rows: readonly FormSubmission[],
): Promise<SubmissionView[]> {
  const ids = rows.map((row) => row.id)
  const files = ids.length
    ? await queries.db
        .select()
        .from(queries.schema.formFiles)
        .where(inArray(queries.schema.formFiles.submissionId, ids))
    : []
  return rows.map(({ data, ...row }) => ({
    ...row,
    answers: answersOf(data),
    files: files
      .filter((file) => file.submissionId === row.id)
      .map(({ id, field, name, mimeType, size }) => ({ id, field, name, mimeType, size })),
  }))
}

export async function listSubmissions(
  runtime: Runtime,
  options: {
    formId?: string | undefined
    status?: FormSubmissionStatus | undefined
    limit: number
    cursor?: string | undefined
  },
): Promise<{ items: SubmissionView[]; nextCursor: string | null }> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const table = schema.formSubmissions
  const after = options.cursor ? decodeCursor(options.cursor) : undefined
  const rows = await db
    .select()
    .from(table)
    .where(
      and(
        options.formId ? eq(table.formId, options.formId) : undefined,
        options.status ? eq(table.status, options.status) : sql`${table.status} <> 'spam'`,
        after
          ? or(
              lt(table.createdAt, new Date(after.at)),
              and(eq(table.createdAt, new Date(after.at)), lt(table.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(table.createdAt), desc(table.id))
    .limit(options.limit + 1)
  const page = rows.slice(0, options.limit)
  const last = page.at(-1)
  return {
    items: await withFiles(queries, page),
    nextCursor:
      rows.length > options.limit && last
        ? encodeCursor({ at: last.createdAt.getTime(), id: last.id })
        : null,
  }
}

const submissionNotFound = () =>
  new ApiError(404, 'submission_not_found', 'Nothing was sent with that id')

export async function getSubmission(runtime: Runtime, id: string): Promise<SubmissionView> {
  const queries = commonQueries(runtime.handle)
  const [row] = await queries.db
    .select()
    .from(queries.schema.formSubmissions)
    .where(eq(queries.schema.formSubmissions.id, id))
  if (!row) throw submissionNotFound()
  const [view] = await withFiles(queries, [row])
  return view as SubmissionView
}

export async function setSubmissionStatus(
  runtime: Runtime,
  id: string,
  status: FormSubmissionStatus,
): Promise<SubmissionView> {
  const { db, schema } = commonQueries(runtime.handle)
  await getSubmission(runtime, id)
  await db.update(schema.formSubmissions).set({ status }).where(eq(schema.formSubmissions.id, id))
  return getSubmission(runtime, id)
}

/** Deletes a submission and its files, from storage too. */
export async function deleteSubmission(runtime: Runtime, id: string): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  const view = await getSubmission(runtime, id)
  const keys = view.files.length
    ? (
        await db
          .select({ key: schema.formFiles.storageKey })
          .from(schema.formFiles)
          .where(eq(schema.formFiles.submissionId, id))
      ).map((row) => row.key)
    : []
  await db.delete(schema.formSubmissions).where(eq(schema.formSubmissions.id, id))
  if (keys.length > 0) await runtime.media.storage?.delete(keys)
}

export async function submissionFile(runtime: Runtime, submissionId: string, fileId: string) {
  const { db, schema } = commonQueries(runtime.handle)
  const [file] = await db
    .select()
    .from(schema.formFiles)
    .where(and(eq(schema.formFiles.id, fileId), eq(schema.formFiles.submissionId, submissionId)))
  if (!file) throw new ApiError(404, 'file_not_found', 'No such file')
  const object = await runtime.media.storage?.get(file.storageKey)
  if (!object) throw new ApiError(404, 'file_not_found', 'The file is no longer stored')
  return { file, object }
}

/** A cell a spreadsheet won't run as a formula, quoted as CSV needs. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** Everything sent with one form, as CSV: a column per question, as labelled when it was asked. */
export async function exportForm(runtime: Runtime, formId: string): Promise<string> {
  const { db, schema } = commonQueries(runtime.handle)
  const rows = await db
    .select()
    .from(schema.formSubmissions)
    .where(eq(schema.formSubmissions.formId, formId))
    .orderBy(desc(schema.formSubmissions.createdAt))
    .limit(MAX_EXPORT)
  const columns = new Map<string, string>()
  for (const row of rows) {
    for (const answer of answersOf(row.data)) {
      if (!columns.has(answer.name)) columns.set(answer.name, answer.label)
    }
  }
  const header = ['Sent', 'Status', ...columns.values()]
  const lines = rows.map((row) => {
    const answers = new Map(answersOf(row.data).map((answer) => [answer.name, answer.value]))
    return [
      row.createdAt.toISOString(),
      row.status,
      ...[...columns.keys()].map((name) => {
        const value = answers.get(name)
        return Array.isArray(value) ? value.join('; ') : (value ?? '')
      }),
    ]
  })
  return `${[header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`
}
