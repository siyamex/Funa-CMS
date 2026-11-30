import { MAP_ORIGIN } from '@funa-cms/shared'
import { Hono } from 'hono'
import type { ServerConfig } from '../config'
import type { AppEnv } from '../middleware'

/** The admin's built files. Bun reads them from disk, Workers from the static assets binding. */
export interface AdminAssets {
  /** The file at `path`, relative to the admin build, or null when there's no such file. */
  get(path: string): Promise<Response | null>
}

const PREFIX = '/admin/'
const INDEX = 'index.html'

/** Only plain relative paths: no dot segments, hidden files, backslashes or encoded tricks. */
const SAFE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/** Vite puts hashed bundles under `assets/`, so their contents never change at a given URL. */
const isHashedAsset = (path: string) => path.startsWith('assets/')

/**
 * The admin is a single-page app: its scripts run only from this origin, it talks only to this API,
 * and no other site may frame it. Media can come from a CDN when one is configured.
 */
const EMBED_ORIGINS = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  MAP_ORIGIN,
] as const

function contentSecurityPolicy(config: ServerConfig): string {
  const mediaOrigin = config.media.publicUrl ? ` ${new URL(config.media.publicUrl).origin}` : ''
  return [
    "default-src 'self'",
    "script-src 'self'",
    // React sets style attributes, which CSP counts as inline styles.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${mediaOrigin}`,
    `media-src 'self' blob:${mediaOrigin}`,
    "connect-src 'self'",
    "font-src 'self'",
    // The page builder shows videos and maps as the site will, from their own players, and Settings,
    // The Theme page shows the site itself, from this same origin, in a live preview.
    `frame-src 'self' ${EMBED_ORIGINS.join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * Serves the built admin under `/admin/`. Paths that aren't files get `index.html`, so the app's own
 * router can handle deep links such as `/admin/posts/123`. Mounted ahead of the API's security headers,
 * which forbid scripts, and sets its own.
 */
export function adminAppRoutes(config: ServerConfig, assets: AdminAssets | null) {
  const policy = contentSecurityPolicy(config)
  const securityHeaders = {
    'content-security-policy': policy,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'same-origin',
  }

  const notBuilt = () =>
    new Response('The admin has not been built. Run `bun run --filter @funa-cms/admin build`.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8', ...securityHeaders },
    })

  const serve = (file: Response, path: string) => {
    const headers = new Headers(file.headers)
    for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value)
    headers.set(
      'cache-control',
      isHashedAsset(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
    )
    return new Response(file.body, { status: 200, headers })
  }

  return new Hono<AppEnv>()
    .get('/', (c) => c.redirect(PREFIX, 301))
    .get('/*', async (c) => {
      if (!assets) return notBuilt()
      let path: string
      try {
        path = decodeURIComponent(c.req.path.slice(PREFIX.length))
      } catch {
        return c.notFound()
      }

      if (path !== '' && SAFE_PATH.test(path)) {
        const file = await assets.get(path)
        if (file) return serve(file, path)
        // A missing script or image is a real 404. Serving the page in its place would confuse the
        // browser and hide the mistake.
        if (/\.[a-z0-9]+$/i.test(path)) return c.notFound()
      } else if (path !== '') {
        return c.notFound()
      }

      const index = await assets.get(INDEX)
      return index ? serve(index, INDEX) : notBuilt()
    })
}
