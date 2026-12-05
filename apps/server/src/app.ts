import { commonQueries } from '@funa-cms/db/common'
import { MAX_FORM_FILE_BYTES, MAX_FORM_FILES } from '@funa-cms/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { csrf } from 'hono/csrf'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import type { ServerConfig } from './config'
import { ApiError, handleError, handleNotFound } from './errors'
import { type AppEnv, resolveActor, useRuntime } from './middleware'
import { type AdminAssets, adminAppRoutes } from './routes/admin-app'
import { blockRoutes } from './routes/blocks'
import { commentRoutes } from './routes/comments'
import { discoveryRoutes } from './routes/discovery'
import { formRoutes } from './routes/forms'
import { exportRoutes, importRoutes, MAX_IMPORT_BYTES } from './routes/import'
import { meRoutes } from './routes/me'
import { mediaRoutes } from './routes/media'
import { mediaFileRoutes } from './routes/media-files'
import { pluginRoutes } from './routes/plugins'
import { postTypeRoutes } from './routes/post-types'
import { postRoutes } from './routes/posts'
import { sampleContentRoutes } from './routes/sample-content'
import { cacheRoutes, settingsRoutes } from './routes/settings'
import { setupRoutes } from './routes/setup'
import { siteRoutes } from './routes/site'
import { taxonomyRoutes, termRoutes } from './routes/taxonomies'
import { authorRoutes, userRoutes } from './routes/users'
import type { Runtime } from './runtime'
import { findRedirect, isQueryAddress, redirectResponse } from './services/redirects'
import { isSitePath, type SiteRenderer } from './site-renderer'

/**
 * A request answered before its body was read, such as a sign-in refused by the rate limit, still has
 * that body on the connection. Servers then close the connection rather than read it, and a client
 * already sending its next request on it sees the connection reset. So the body is read to the end.
 */
export const drainUnreadBody: MiddlewareHandler = async (c, next) => {
  await next()
  const raw = c.req.raw
  if (raw.body && !raw.bodyUsed) await raw.arrayBuffer().catch(() => undefined)
}

/** Large enough for a big post's AST. File uploads have their own limit, from the config. */
const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024
/** Room for the multipart boundaries and the alt text and caption fields around the file. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024

export interface AppOptions {
  config: ServerConfig
  getRuntime: () => Promise<Runtime>
  /** The built admin, served under `/admin/`. Null answers there that it hasn't been built. */
  adminAssets?: AdminAssets | null
  /** The public website, which renders every other address. Null leaves them as 404s. */
  site?: SiteRenderer | null
}

export function createApp({ config, getRuntime, adminAssets = null, site = null }: AppOptions) {
  const runtime = useRuntime(getRuntime)
  const checkCsrf = csrf({ origin: config.trustedOrigins })
  const tooLarge = () => {
    throw new ApiError(413, 'body_too_large', 'The request body is too large')
  }
  const jsonBodyLimit = bodyLimit({ maxSize: MAX_JSON_BODY_BYTES, onError: tooLarge })
  const uploadBodyLimit = bodyLimit({
    maxSize: config.media.maxUploadBytes + MULTIPART_OVERHEAD_BYTES,
    onError: tooLarge,
  })
  // A form's files, each up to their limit, and its answers.
  const formBodyLimit = bodyLimit({
    maxSize: MAX_FORM_FILES * MAX_FORM_FILE_BYTES + MULTIPART_OVERHEAD_BYTES,
    onError: tooLarge,
  })
  const importBodyLimit = bodyLimit({
    maxSize: MAX_IMPORT_BYTES + MULTIPART_OVERHEAD_BYTES,
    onError: tooLarge,
  })

  const app = new Hono<AppEnv>()
  app.onError(handleError)
  app.notFound(handleNotFound)

  return (
    app
      .use(requestId())
      // Before the security headers below, which are right for JSON but would stop other sites,
      // such as the public theme, from showing images. It sets its own.
      .use('/media/*', runtime)
      .route('/media', mediaFileRoutes)
      // Also ahead of the API's headers, whose policy forbids scripts. It sets a policy of its own.
      .route('/admin', adminAppRoutes(config, adminAssets))
      // Feeds, sitemaps and robots.txt: the same whatever the theme, so this server answers them.
      .route('/', discoveryRoutes(runtime))
      // The public website: everything that isn't the API, the admin or media. Also ahead of the API's
      // security headers, since pages load styles, images and scripts. The theme sets its own.
      .use('*', async (c, next) => {
        if (!isSitePath(c.req.method, c.req.path)) return next()
        const url = new URL(c.req.url)
        const redirect = async () => {
          try {
            return await findRedirect(await getRuntime(), url)
          } catch (error) {
            // A missing page stays missing, rather than failing, when the lookup can't be made.
            console.error('[redirects] Could not look up an old address', error)
            return null
          }
        }
        // `/?p=21` would otherwise show the home page, so an old query address is looked up first.
        if (isQueryAddress(url)) {
          const location = await redirect()
          if (location) return redirectResponse(location)
        }
        if (!site) {
          const location = await redirect()
          return location ? redirectResponse(location) : next()
        }
        const response = await site.render(c.req.raw)
        // Only an address with nothing at it is looked up, so pages that exist never wait on this.
        if (response.status !== 404) return response
        const location = await redirect()
        if (!location) return response
        await response.body?.cancel()
        return redirectResponse(location)
      })
      .use(
        secureHeaders({
          // This app only serves JSON, so nothing it returns should ever load or run anything.
          contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
        }),
      )

      // Liveness: the process is up. Touches nothing, so it stays cheap and can't fail on the database.
      .get('/health', (c) => c.json({ status: 'ok' as const }))

      // Readiness: the process can serve traffic. The reason for a failure goes to the log only.
      .get('/ready', runtime, async (c) => {
        try {
          const { db, schema } = commonQueries(c.get('runtime').handle)
          await db.select({ key: schema.settings.key }).from(schema.settings).limit(1)
          return c.json({ status: 'ready' as const })
        } catch (error) {
          console.error('[ready] Database check failed', error)
          return c.json({ status: 'unavailable' as const }, 503)
        }
      })

      .use(
        '/api/*',
        cors({
          origin: config.trustedOrigins,
          credentials: true,
          allowHeaders: ['Content-Type', 'Authorization', 'If-None-Match'],
          // So a theme or the admin on another origin can revalidate with the ETag.
          exposeHeaders: ['ETag', 'X-Cache'],
          allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
          maxAge: 600,
        }),
      )
      // Blocks cross-site form posts, which skip CORS preflight and would carry the session cookie.
      // Browsers always send one of these headers on such requests, so a request with neither isn't
      // from a browser, and CSRF can't apply. Hono would otherwise refuse any bodyless DELETE from
      // a script or CLI, because it treats a missing content type as a form.
      .use('/api/*', async (c, next) => {
        if (!c.req.header('origin') && !c.req.header('sec-fetch-site')) return next()
        return checkCsrf(c, next)
      })
      .use('/api/*', drainUnreadBody)
      .use('/api/*', (c, next) => {
        if (c.req.method !== 'POST') return jsonBodyLimit(c, next)
        if (c.req.path === '/api/media') return uploadBodyLimit(c, next)
        if (c.req.path === '/api/import/wxr' || c.req.path === '/api/import/site') {
          return importBodyLimit(c, next)
        }
        if (c.req.path === '/api/forms/submit') return formBodyLimit(c, next)
        return jsonBodyLimit(c, next)
      })
      .use('/api/*', runtime)

      // Better-Auth reads the session itself, so this comes before `resolveActor`.
      .on(['GET', 'POST'], '/api/auth/*', (c) => c.get('runtime').auth.handler(c.req.raw))

      .use('/api/*', resolveActor)
      .route('/api/setup', setupRoutes)
      .route('/api/me', meRoutes)
      .route('/api/posts', postRoutes)
      .route('/api/post-types', postTypeRoutes)
      .route('/api/taxonomies', taxonomyRoutes)
      .route('/api/terms', termRoutes)
      .route('/api/comments', commentRoutes)
      .route('/api/settings', settingsRoutes)
      .route('/api/plugins', pluginRoutes)
      .route('/api/users', userRoutes)
      .route('/api/authors', authorRoutes)
      .route('/api/media', mediaRoutes)
      .route('/api/cache', cacheRoutes)
      .route('/api/site', siteRoutes)
      .route('/api/import', importRoutes)
      .route('/api/sample-content', sampleContentRoutes)
      .route('/api/export', exportRoutes)
      .route('/api/forms', formRoutes)
      .route('/api/blocks', blockRoutes)
  )
}

export type AppType = ReturnType<typeof createApp>
