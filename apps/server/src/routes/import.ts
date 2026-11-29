import { commonQueries } from '@funa-cms/db/common'
import { roleSchema } from '@funa-cms/shared'
import { WxrError } from '@funa-cms/wxr-import'
import { and, eq, lt } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { ApiError } from '../errors'
import { exportSite, importSite, parseSiteBundle, SiteImportError } from '../import/site-bundle'
import { type ImportReport, type ImportTally, importWxr, WxrImportError } from '../import/wxr'
import { type AppEnv, currentActor, requireCapability } from '../middleware'
import type { Runtime } from '../runtime'
import { waitUntilFor } from './wait-until'

/**
 * Imports a WXR export, or another Funa CMS site's, uploaded from the admin. The answer is
 * a stream of JSON lines, one every moment or so while the import runs, then the report:
 *
 *   {"type":"progress","counts":{...}}
 *   {"type":"done","report":{...}}     or     {"type":"error","message":"..."}
 *
 * The import carries on if the page is closed, as far as the platform lets it: on Bun to the end, on
 * Workers within the request's limits. Whatever it finished stays, and running it again continues.
 */

/** The export is held in memory, since it's read twice. Workers refuse bodies over 100 MB. */
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024
const WXR_FIELDS = new Set(['file', 'role', 'media', 'pingbacks'])
const SITE_FIELDS = new Set(['file', 'media', 'settings'])
const LOCK_KEY = 'system.import-lock'
/** A lock nobody has renewed for this long belongs to an import that died. */
const LOCK_STALE_MS = 2 * 60 * 1000
const LOCK_RENEW_MS = 20 * 1000
const PROGRESS_EVERY_MS = 500

export type ImportEvent =
  | { type: 'progress'; counts: ImportCounts }
  | { type: 'done'; report: ImportReport }
  | { type: 'error'; message: string }

export interface ImportCounts {
  users: ImportTally
  terms: ImportTally
  posts: ImportTally
  comments: ImportTally
  menus: ImportTally
  media: ImportTally
  redirects: number
}

const countsOf = (report: ImportReport): ImportCounts => ({
  users: { ...report.users },
  terms: { ...report.terms },
  posts: { ...report.posts },
  comments: { ...report.comments },
  menus: { ...report.menus },
  media: { ...report.media },
  redirects: report.redirects,
})

const bad = (code: string, message: string) => new ApiError(400, code, message)

/** One import at a time, since two at once would both bring in the same posts. */
async function claimLock(runtime: Runtime): Promise<boolean> {
  const { db, schema } = commonQueries(runtime.handle)
  await db
    .delete(schema.settings)
    .where(
      and(
        eq(schema.settings.key, LOCK_KEY),
        lt(schema.settings.updatedAt, new Date(Date.now() - LOCK_STALE_MS)),
      ),
    )
  const claimed = await db
    .insert(schema.settings)
    .values({ key: LOCK_KEY, value: {}, autoload: false })
    .onConflictDoNothing()
    .returning({ key: schema.settings.key })
  return claimed.length === 1
}

async function renewLock(runtime: Runtime): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  await db
    .update(schema.settings)
    .set({ updatedAt: new Date() })
    .where(eq(schema.settings.key, LOCK_KEY))
}

async function releaseLock(runtime: Runtime): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  await db.delete(schema.settings).where(eq(schema.settings.key, LOCK_KEY))
}

/** The fields of an uploaded export, with the file read and checked. */
async function readFields(c: Context<AppEnv>, fields: ReadonlySet<string>) {
  const type = c.req.header('content-type') ?? ''
  if (!/^multipart\/form-data\s*;/i.test(type)) {
    throw new ApiError(415, 'expected_multipart', 'Send the export as multipart/form-data')
  }
  let body: Record<string, string | File | (string | File)[]>
  try {
    body = await c.req.parseBody({ all: true })
  } catch {
    throw bad('invalid_multipart', 'The upload could not be read')
  }
  for (const name of Object.keys(body)) {
    if (!fields.has(name)) throw bad('unknown_field', `Unexpected field "${name}"`)
  }
  const file = body['file']
  if (!(file instanceof File)) throw bad('file_required', 'Attach the export in the "file" field')
  if (file.size === 0) throw bad('empty_file', 'The export is empty')
  if (file.size > MAX_IMPORT_BYTES) {
    throw new ApiError(413, 'file_too_large', 'The export is too large', {
      maxBytes: MAX_IMPORT_BYTES,
    })
  }
  const text = (name: string) => {
    const value = body[name]
    if (value === undefined) return undefined
    if (typeof value !== 'string') throw bad('invalid_field', `"${name}" must be text`)
    return value
  }
  const flag = (name: string, fallback: boolean) => {
    const value = text(name)
    if (value === undefined) return fallback
    if (value !== 'true' && value !== 'false') {
      throw bad('invalid_field', `"${name}" must be true or false`)
    }
    return value === 'true'
  }
  return { bytes: new Uint8Array(await file.arrayBuffer()), text, flag }
}

async function readUpload(c: Context<AppEnv>) {
  const { bytes, text, flag } = await readFields(c, WXR_FIELDS)
  const role = roleSchema.safeParse(text('role') ?? 'author')
  if (!role.success || role.data === 'super_admin') {
    throw bad(
      'invalid_role',
      'People can be imported as editors, authors, contributors or subscribers',
    )
  }
  return {
    bytes,
    role: role.data,
    includeMedia: flag('media', true),
    includePingbacks: flag('pingbacks', false),
  }
}

/** What people see when an import stops, without the server's internals. */
function messageFor(error: unknown): string {
  if (
    error instanceof WxrError ||
    error instanceof WxrImportError ||
    error instanceof SiteImportError
  ) {
    return error.message
  }
  console.error('[import] The import stopped', error)
  return 'The import stopped because of a problem on the server. What came in before stays: run it again to carry on.'
}

/**
 * Runs an import with the lock held, answering with its progress as a stream of JSON lines. The import
 * goes on if the page stops reading, as far as the platform allows.
 */
async function streamImport(
  c: Context<AppEnv>,
  run: (onProgress: (report: ImportReport) => void) => Promise<ImportReport>,
): Promise<Response> {
  const runtime = c.get('runtime')
  if (!(await claimLock(runtime))) {
    throw new ApiError(
      409,
      'import_running',
      'An import is already running. Wait for it to finish.',
    )
  }

  const encoder = new TextEncoder()
  // Set by the stream as it's made. Cast, since TypeScript can't see the callback assign it.
  let controller = null as ReadableStreamDefaultController<Uint8Array> | null
  let open = true
  const send = (event: ImportEvent) => {
    if (!open || !controller) return
    try {
      controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
    } catch {
      // The page went away. The import goes on without anyone watching.
      open = false
    }
  }
  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController
    },
    cancel() {
      open = false
    },
  })

  let lastProgress = 0
  let lastRenewal = Date.now()
  const work = (async () => {
    try {
      const report = await run((progress) => {
        const now = Date.now()
        if (now - lastRenewal >= LOCK_RENEW_MS) {
          lastRenewal = now
          renewLock(runtime).catch((error: unknown) => {
            console.error('[import] Could not renew the import lock', error)
          })
        }
        if (now - lastProgress < PROGRESS_EVERY_MS) return
        lastProgress = now
        send({ type: 'progress', counts: countsOf(progress) })
      })
      send({ type: 'done', report })
    } catch (error) {
      send({ type: 'error', message: messageFor(error) })
    } finally {
      await releaseLock(runtime).catch((error: unknown) => {
        console.error('[import] Could not release the import lock', error)
      })
      if (open) {
        open = false
        try {
          controller?.close()
        } catch {
          // Already closed by the page going away.
        }
      }
    }
  })()
  // Keeps the import going on Workers after the page stops reading, as long as the platform allows.
  waitUntilFor(c)?.(work)

  return new Response(body, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

export const importRoutes = new Hono<AppEnv>()
  .post('/wxr', requireCapability('import.run'), async (c) => {
    const runtime = c.get('runtime')
    const actor = currentActor(c)
    const upload = await readUpload(c)
    return streamImport(c, (onProgress) =>
      importWxr(runtime, () => new Blob([upload.bytes]).stream(), {
        fallbackAuthorId: actor.id,
        role: upload.role,
        includeMedia: upload.includeMedia,
        includePingbacks: upload.includePingbacks,
        onProgress,
      }),
    )
  })
  // Another Funa CMS site's export, from Import and export there.
  .post('/site', requireCapability('import.run'), async (c) => {
    const runtime = c.get('runtime')
    const actor = currentActor(c)
    const { bytes, flag } = await readFields(c, SITE_FIELDS)
    const includeMedia = flag('media', true)
    const includeSettings = flag('settings', true)
    // Read before the lock is taken, so a file that isn't an export is refused straight away.
    let bundle: unknown
    try {
      bundle = parseSiteBundle(bytes)
    } catch (error) {
      if (error instanceof SiteImportError) throw bad('invalid_export', error.message)
      throw error
    }
    return streamImport(c, (onProgress) =>
      importSite(runtime, bundle, {
        fallbackAuthorId: actor.id,
        includeMedia,
        includeSettings,
        onProgress,
      }),
    )
  })

/**
 * The whole site as one JSON file, to bring into another Funa CMS site, or to keep. It's written
 * as it's read, so a large site never has to fit in memory.
 */
export const exportRoutes = new Hono<AppEnv>().get(
  '/site',
  requireCapability('site.export'),
  (c) => {
    const day = new Date().toISOString().slice(0, 10)
    return new Response(exportSite(c.get('runtime')), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="site-export-${day}.json"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  },
)
