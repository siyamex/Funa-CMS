import { commonQueries, connect } from '@funa-cms/db'
import { DEFAULT_DATABASE_URL, fromRepoRoot, prepareLocalUrl } from '@funa-cms/db/local-url'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { createApp } from '../app'
import { firstForwardedAddress, withClientIp } from '../client-ip'
import { ConfigError, parseConfig } from '../config'
import { createPluginUploadStore, withUploadedPlugins } from '../plugin-uploads/store'
import { installedPlugins } from '../plugins'
import { createRuntime, createRuntimeHolder } from '../runtime'
import { runScheduledTasks } from '../services/scheduler'
import { createHttpSiteRenderer } from '../site-renderer'
import { createDirectoryAssets, hasAdminBuild } from './admin-assets'
import { bunCacheServices, bunMediaServices } from './bun-services'

const DEFAULT_PORT = 3000
/** Where `vite build` in apps/admin writes, relative to the repo root. */
const DEFAULT_ADMIN_DIR = 'apps/admin/dist/admin'
const DEFAULT_SCHEDULER_INTERVAL_MS = 60_000
/** Where uploaded plugins are kept, relative to the repo root. */
const DEFAULT_PLUGIN_DIR = 'data/plugins'

async function main(): Promise<void> {
  const env = process.env
  const config = parseConfig(env)

  const handle = await connect({
    url: prepareLocalUrl(env['DATABASE_URL'] || DEFAULT_DATABASE_URL),
    authToken: env['DATABASE_AUTH_TOKEN'] || undefined,
  })

  // Applied at boot so an upgrade only needs a restart. Turn this off when running several replicas
  // and migrate as a deploy step instead, because replicas would race each other here.
  if (env['AUTO_MIGRATE'] !== 'false') await migrateDatabase(handle)

  // A new install gets a one-time token, shown only to whoever can read the server's output. An open
  // setup page would let anyone who finds the site first make themselves its admin.
  const { db, schema } = commonQueries(handle)
  const hasUsers = (await db.select({ id: schema.users.id }).from(schema.users).limit(1)).length > 0
  if (!hasUsers && !config.setupToken) {
    config.setupToken = crypto.randomUUID()
    console.log(`\nNo admin account exists yet. Your setup token is:\n\n  ${config.setupToken}\n`)
  }

  const media = await bunMediaServices(env)
  const cache = bunCacheServices(env)
  // Uploaded plugins are kept on disk and loaded with the site's own. Installing them is off unless
  // the server is told otherwise: their code runs with the site's full access.
  const pluginUploads = createPluginUploadStore({
    root: fromRepoRoot(env['PLUGIN_DIR'] || DEFAULT_PLUGIN_DIR),
    installsAllowed: env['PLUGIN_UPLOADS'] === 'true',
  })
  const getRuntime = createRuntimeHolder(async (requestReload) => {
    const { installedPlugins: plugins, problems } = await withUploadedPlugins(
      installedPlugins,
      pluginUploads,
    )
    for (const problem of problems) console.error(`[plugins] ${problem.slug}: ${problem.message}`)
    return createRuntime({
      handle,
      config,
      media,
      cache,
      installedPlugins: plugins,
      pluginUploads,
      uploadProblems: problems,
      requestReload,
    })
  })
  await getRuntime()
  const adminDir = fromRepoRoot(env['ADMIN_DIR'] || DEFAULT_ADMIN_DIR)
  const adminBuilt = await hasAdminBuild(adminDir)
  if (!adminBuilt) {
    console.log('The admin has not been built. Run: bun run --filter @funa-cms/admin build')
  }
  const app = createApp({
    config,
    getRuntime,
    adminAssets: adminBuilt ? createDirectoryAssets(adminDir) : null,
    // The public website runs as its own process. Without it, only the API and admin answer.
    site: env['SITE_URL'] ? createHttpSiteRenderer(env['SITE_URL']) : null,
  })

  // Only trust a forwarded address when told a proxy is in front. Otherwise anyone could set the header.
  const proxyHeader = env['TRUST_PROXY_HEADER']?.toLowerCase() || null

  const server = Bun.serve({
    port: Number(env['PORT']) || DEFAULT_PORT,
    hostname: env['HOST'] || '0.0.0.0',
    fetch(request, bunServer) {
      const ip = proxyHeader
        ? firstForwardedAddress(request.headers.get(proxyHeader))
        : bunServer.requestIP(request)?.address
      return app.fetch(withClientIp(request, ip))
    },
  })
  console.log(`Listening on ${server.url.href} (database: ${handle.driver})`)

  // Safe on every replica, because publishing a post is guarded by its version. A tick that outlasts the
  // interval is left to finish rather than overlapped.
  let ticking = false
  const tick = async () => {
    if (ticking) return
    ticking = true
    try {
      await runScheduledTasks(await getRuntime())
    } catch (error) {
      console.error('[scheduler] Run failed', error)
    } finally {
      ticking = false
    }
  }
  const scheduler = setInterval(
    tick,
    Number(env['SCHEDULER_INTERVAL_MS']) || DEFAULT_SCHEDULER_INTERVAL_MS,
  )
  // Immediately too, so posts that came due while the server was down don't wait.
  void tick()

  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    clearInterval(scheduler)
    await server.stop()
    await (await getRuntime()).plugins.dispose()
    await handle.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : error)
  process.exit(1)
})
