import { uploadTypes } from '@funa-cms/shared'
import { Hono } from 'hono'
import { etagMatches, parseRange } from '../media/range'
import { type ByteRange, MEDIA_KEY_PATTERN } from '../media/storage'
import type { AppEnv } from '../middleware'

const PREFIX = '/media/'

/** File types by extension. Keys only ever carry these, so a stored file can't pick its own type. */
const contentTypes: Record<string, string> = Object.fromEntries(
  Object.entries(uploadTypes).map(([mimeType, { extension }]) => [extension, mimeType]),
)

/**
 * Keys contain a unique id, so a file at a URL never changes and browsers and CDNs may keep it for a
 * year. A deleted file can therefore stay in a CDN's cache until it expires or is purged there.
 */
const CACHE_CONTROL = 'public, max-age=31536000, immutable'

/**
 * Even a file that's been misidentified can't run script: `sandbox` gives it an opaque origin with no
 * scripts. PDFs are the exception, because Chrome refuses to show a sandboxed PDF. Its viewer runs
 * PDF scripts in its own sandbox, away from the site.
 */
const SANDBOXED_POLICY =
  "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
const PDF_POLICY = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"

function keyFromPath(path: string): string | null {
  if (!path.startsWith(PREFIX)) return null
  try {
    const key = decodeURIComponent(path.slice(PREFIX.length))
    return MEDIA_KEY_PATTERN.test(key) ? key : null
  } catch {
    return null
  }
}

const notFound = () =>
  new Response(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }), {
    status: 404,
    headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
  })

/**
 * Serves uploads straight from storage, with no database lookup. Mounted ahead of the API's security
 * headers, which would block other sites, such as the public theme, from showing these files.
 */
export const mediaFileRoutes = new Hono<AppEnv>().get('/*', async (c) => {
  const storage = c.get('runtime').media.storage
  const key = keyFromPath(c.req.path)
  if (!storage || !key) return notFound()

  const extension = key.slice(key.lastIndexOf('.') + 1)
  const contentType = contentTypes[extension] ?? 'application/octet-stream'
  const headers = new Headers({
    'content-type': contentType,
    'cache-control': CACHE_CONTROL,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'content-security-policy': extension === 'pdf' ? PDF_POLICY : SANDBOXED_POLICY,
    // Lets the theme, which usually runs on another origin, embed these.
    'cross-origin-resource-policy': 'cross-origin',
    'referrer-policy': 'no-referrer',
  })

  const isHead = c.req.method === 'HEAD'
  const rangeHeader = c.req.header('range')

  // Answered from metadata alone, so no file is opened just to say "unchanged".
  if (isHead || rangeHeader || c.req.header('if-none-match')) {
    const info = await storage.head(key)
    if (!info) return notFound()
    if (info.etag) headers.set('etag', info.etag)
    if (etagMatches(c.req.header('if-none-match'), info.etag)) {
      return new Response(null, { status: 304, headers })
    }

    let range: ByteRange | undefined
    // If-Range: only honour the range if the client's copy is the current one.
    const ifRange = c.req.header('if-range')
    if (rangeHeader && (!ifRange || ifRange === info.etag)) {
      const parsed = parseRange(rangeHeader, info.size)
      if (parsed.kind === 'unsatisfiable') {
        headers.set('content-range', `bytes */${info.size}`)
        headers.delete('content-type')
        return new Response(null, { status: 416, headers })
      }
      if (parsed.kind === 'partial') range = parsed.range
    }

    if (isHead) {
      headers.set('content-length', String(range ? range.length : info.size))
      if (range) {
        headers.set(
          'content-range',
          `bytes ${range.offset}-${range.offset + range.length - 1}/${info.size}`,
        )
      }
      return new Response(null, { status: range ? 206 : 200, headers })
    }

    const object = await storage.get(key, range)
    if (!object) return notFound()
    if (range) {
      headers.set('content-length', String(range.length))
      headers.set(
        'content-range',
        `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`,
      )
      return new Response(object.body, { status: 206, headers })
    }
    headers.set('content-length', String(object.size))
    return new Response(object.body, { status: 200, headers })
  }

  const object = await storage.get(key)
  if (!object) return notFound()
  if (object.etag) headers.set('etag', object.etag)
  headers.set('content-length', String(object.size))
  return new Response(object.body, { status: 200, headers })
})
