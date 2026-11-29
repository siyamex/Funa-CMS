import { commonQueries } from '@funa-cms/db/common'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { type CacheOptions, cachedBody, cacheKey } from '../cache/respond'
import { cacheTags } from '../cache/tags'
import type { AppEnv } from '../middleware'
import { feedFor, robotsFor, type SitemapPart, sitemapFor } from '../services/discovery'
import { siteIcon } from '../services/site'

/** Everything these files show can change with any published change, setting or term. */
const TAGS = [cacheTags.settings, cacheTags.postLists, cacheTags.allPosts, cacheTags.terms]
const RSS = 'application/rss+xml; charset=utf-8'
const XML = 'application/xml; charset=utf-8'
const TEXT = 'text/plain; charset=utf-8'

const notFound = () =>
  new Response('Not found\n', {
    status: 404,
    headers: { 'content-type': TEXT, 'x-content-type-options': 'nosniff' },
  })

/** A path segment as addresses spell it: decoded and lower-cased, or null if it can't be read. */
function segment(raw: string): string | null {
  try {
    return decodeURIComponent(raw).normalize('NFC').toLowerCase()
  } catch {
    return null
  }
}

const PAGE = /^[1-9]\d{0,5}$/
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Reads `?part=` and friends. Anything not understood is null, which is a 404. */
function sitemapPart(query: Record<string, string>): SitemapPart | null {
  const page = query['page'] ?? '1'
  if (!PAGE.test(page)) return null
  switch (query['part']) {
    case undefined:
      return Object.keys(query).length === 0 ? { kind: 'index' } : null
    case 'home':
      return { kind: 'home' }
    case 'posts':
      return query['type'] && NAME.test(query['type'])
        ? { kind: 'posts', type: query['type'], page: Number(page) }
        : null
    case 'terms':
      return query['taxonomy'] && NAME.test(query['taxonomy'])
        ? { kind: 'terms', taxonomy: query['taxonomy'], page: Number(page) }
        : null
    case 'authors':
      return { kind: 'authors', page: Number(page) }
    default:
      return null
  }
}

/** Thrown by a builder whose file doesn't exist. Errors are never cached, so neither is the absence. */
class Missing extends Error {}

/** Serves a file from the cache, building it with `build` on a miss. `onMissing` answers otherwise. */
async function cachedFile(
  c: Context<AppEnv>,
  options: CacheOptions & { contentType: string },
  build: () => Promise<string | null>,
  onMissing: () => Response | Promise<Response | undefined> = notFound,
): Promise<Response | undefined> {
  try {
    return await cachedBody(c, options, async () => {
      const body = await build()
      if (body === null) throw new Missing()
      return body
    })
  } catch (error) {
    if (error instanceof Missing) return onMissing()
    throw error
  }
}

/**
 * Files for search engines and feed readers, answered by this server rather than the theme: they're
 * the same whatever the theme, and must work on every platform. Mounted ahead of the website, at
 * addresses it never uses.
 */
export function discoveryRoutes(runtime: MiddlewareHandler<AppEnv>) {
  return (
    new Hono<AppEnv>()
      // Browsers ask for this on every site that names no icon. With one set, they're sent to it;
      // without, they're told there's nothing, rather than shown a 404 they log as an error.
      .get('/favicon.ico', runtime, async (c) => {
        const icon = await siteIcon(c.get('runtime'), commonQueries(c.get('runtime').handle))
        const headers = { 'cache-control': 'public, max-age=3600' }
        if (!icon) return new Response(null, { status: 204, headers })
        return new Response(null, { status: 302, headers: { ...headers, location: icon.url } })
      })
      .get('/robots.txt', runtime, (c) =>
        cachedBody(
          c,
          { key: cacheKey('robots'), tags: [cacheTags.settings], contentType: TEXT },
          () => robotsFor(c.get('runtime')),
        ),
      )
      .get('/sitemap.xml', runtime, async (c) => {
        const part = sitemapPart(c.req.query())
        if (!part) return notFound()
        return cachedFile(
          c,
          { key: cacheKey('sitemap', JSON.stringify(part)), tags: TAGS, contentType: XML },
          () => sitemapFor(c.get('runtime'), part),
        )
      })
      .get('/feed', runtime, (c) =>
        cachedFile(c, { key: cacheKey('feed', 'site'), tags: TAGS, contentType: RSS }, () =>
          feedFor(c.get('runtime'), { kind: 'site' }),
        ),
      )
      .get('/author/:id/feed', runtime, async (c) => {
        const id = c.req.param('id').toUpperCase()
        if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return notFound()
        return cachedFile(
          c,
          { key: cacheKey('feed', 'author', id), tags: TAGS, contentType: RSS },
          () => feedFor(c.get('runtime'), { kind: 'author', id }),
        )
      })
      // `/category/news/feed`. Anything else of this shape, such as a page nested two deep whose slug is
      // `feed`, is left for the website.
      .get('/:taxonomy/:term/feed', runtime, async (c, next) => {
        const taxonomy = segment(c.req.param('taxonomy'))
        const term = segment(c.req.param('term'))
        if (!taxonomy || !term) return next()
        return cachedFile(
          c,
          { key: cacheKey('feed', 'term', taxonomy, term), tags: TAGS, contentType: RSS },
          () => feedFor(c.get('runtime'), { kind: 'term', taxonomy, term }),
          async () => {
            await next()
            return undefined
          },
        )
      })
  )
}
