import type { Context, TypedResponse } from 'hono'
import type { JSONParsed } from 'hono/utils/types'
import { etagMatches } from '../media/range'
import type { AppEnv } from '../middleware'
import { waitUntilFor } from '../routes/wait-until'
import { cacheTags, tagVersions } from './tags'

/** Raise when the shape of a cached response changes, so entries from an older release are ignored. */
const CACHE_FORMAT = 1

interface CacheEntry {
  format: number
  tags: Record<string, number>
  body: string
  etag: string
}

export interface CacheOptions {
  /** What makes this response unique: the route and every parameter that changes its content. */
  key: string
  /** Everything the response depends on. `site` is always added. */
  tags: readonly string[]
}

/**
 * A key from a route name and its parameters. JSON keeps the parts apart, so no value can be crafted to
 * collide with another combination. Missing parameters become null, so they match when omitted.
 */
export const cacheKey = (route: string, ...parts: (string | number | null | undefined)[]) =>
  JSON.stringify([route, ...parts.map((part) => part ?? null)])

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')

const sha256 = async (text: string) =>
  toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

/** Hashed, so keys have a fixed length within every store's limit, whatever the query string holds. */
export const storeKeyFor = async (key: string) => `of:cache:${CACHE_FORMAT}:${await sha256(key)}`

const etagFor = async (body: string) => `"${(await sha256(body)).slice(0, 32)}"`

function parseEntry(raw: string | null): CacheEntry | null {
  if (!raw) return null
  try {
    const entry = JSON.parse(raw) as Partial<CacheEntry>
    if (
      entry.format === CACHE_FORMAT &&
      typeof entry.body === 'string' &&
      typeof entry.etag === 'string' &&
      typeof entry.tags === 'object' &&
      entry.tags !== null
    ) {
      return entry as CacheEntry
    }
  } catch {
    // A damaged entry is a miss. It's overwritten below.
  }
  return null
}

const isFresh = (recorded: Record<string, number>, current: Record<string, number>) =>
  Object.keys(current).length === Object.keys(recorded).length &&
  Object.entries(current).every(([tag, version]) => recorded[tag] === version)

/** Store outages are logged at most once a minute, so a dead Redis can't flood the log. */
let lastStoreWarning = 0
function warnStoreFailed(error: unknown) {
  const now = Date.now()
  if (now - lastStoreWarning < 60_000) return
  lastStoreWarning = now
  console.error('[cache] The cache store failed. Serving uncached until it recovers.', error)
}

type CacheStatus = 'hit' | 'miss' | 'bypass'

function respond(
  c: Context<AppEnv>,
  body: string,
  etag: string,
  status: CacheStatus,
  contentType: string,
) {
  const headers = {
    // Anyone may keep a copy, but must check it's current before use. A 304 costs one tag lookup, and
    // nobody sees a page that's been changed since.
    'cache-control': 'public, no-cache',
    etag,
    'x-cache': status,
    // Some of these, such as feeds, are served ahead of the API's security headers.
    'x-content-type-options': 'nosniff',
  }
  if (etagMatches(c.req.header('if-none-match'), etag)) return c.body(null, 304, headers)
  return c.body(body, 200, { ...headers, 'content-type': contentType })
}

/**
 * Serves a public response from the cache, or builds and caches it. `build` returns the body as text.
 * Signed-in visitors always get a fresh, private response, because what they can see depends on their
 * role.
 *
 * Tag versions are read before `build` runs. If a change lands while the response is being built, the
 * entry is stored with the old versions and is stale at once: a wasted entry, never a wrong one.
 * Errors from `build`, such as a 404, propagate and are never cached.
 */
export async function cachedBody(
  c: Context<AppEnv>,
  options: CacheOptions & { contentType: string },
  build: () => Promise<string>,
): Promise<Response> {
  if (c.get('actor')) {
    const body = await build()
    return c.body(body, 200, {
      'cache-control': 'private, no-cache',
      'content-type': options.contentType,
    })
  }

  const runtime = c.get('runtime')
  const { store, ttlSeconds } = runtime.cache
  if (!store) {
    const body = await build()
    return respond(c, body, await etagFor(body), 'bypass', options.contentType)
  }

  const tags = [...new Set([...options.tags, cacheTags.site])].sort()
  const key = await storeKeyFor(options.key)
  const [versions, raw] = await Promise.all([
    tagVersions(runtime.handle, tags),
    store.get(key).catch((error: unknown) => {
      warnStoreFailed(error)
      return null
    }),
  ])

  const entry = parseEntry(raw)
  if (entry && isFresh(entry.tags, versions)) {
    return respond(c, entry.body, entry.etag, 'hit', options.contentType)
  }

  const body = await build()
  const etag = await etagFor(body)
  const saved: CacheEntry = { format: CACHE_FORMAT, tags: versions, body, etag }
  const write = store.set(key, JSON.stringify(saved), ttlSeconds).catch(warnStoreFailed)
  // The visitor doesn't wait for the write. Workers must be told to let it finish.
  waitUntilFor(c)?.(write)
  return respond(c, body, etag, 'miss', options.contentType)
}

/** `cachedBody` for JSON, typed for the RPC client. */
export async function cachedJson<T>(
  c: Context<AppEnv>,
  options: CacheOptions,
  build: () => Promise<T>,
): Promise<Response & TypedResponse<JSONParsed<T>, 200, 'json'>> {
  const response = await cachedBody(c, { ...options, contentType: 'application/json' }, async () =>
    JSON.stringify(await build()),
  )
  return response as Response & TypedResponse<JSONParsed<T>, 200, 'json'>
}
