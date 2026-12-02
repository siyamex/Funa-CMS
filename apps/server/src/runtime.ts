import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type ContentRegistry,
  createContentRegistry,
  createCoreValidators,
  createHookEngine,
  createPluginHost,
  type HookEngine,
  type PluginDefinition,
  type PluginHost,
} from '@funa-cms/core-sdk'
import type { DatabaseHandle } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { settingsSchemas } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { type Auth, createAuth } from './auth'
import { DEFAULT_CACHE_TTL_SECONDS } from './cache/config'
import type { CacheStore } from './cache/store'
import type { ServerConfig } from './config'
import type { ImageProcessor } from './media/images'
import type { MediaStorage } from './media/storage'
import type { PluginUploadStore, UploadProblem } from './plugin-uploads/store'

export interface MediaServices {
  /** Null when no storage is configured. Uploads are then refused, and nothing is served. */
  storage: MediaStorage | null
  /** Null where nothing can resize images. Uploads still work, without resized copies. */
  images: ImageProcessor | null
}

export interface CacheServices {
  /** Null turns caching off. Responses still get ETags, so browsers can revalidate. */
  store: CacheStore | null
  ttlSeconds: number
}

/** Everything a request needs. Built once per process or Worker isolate. */
export interface Runtime {
  handle: DatabaseHandle
  config: ServerConfig
  media: MediaServices
  cache: CacheServices
  auth: Auth
  hooks: HookEngine
  content: ContentRegistry
  plugins: PluginHost
  installedPlugins: readonly PluginDefinition[]
  /** Where uploaded plugins are kept and installed. Null where code can't be added, as on Workers. */
  pluginUploads: PluginUploadStore | null
  /** Uploaded plugins whose code wouldn't load, and why. */
  uploadProblems: readonly UploadProblem[]
  /** Rebuilds on the next request, after a change to the active plugins. */
  requestReload: () => void
}

export interface RuntimeOptions {
  handle: DatabaseHandle
  config: ServerConfig
  media?: MediaServices
  cache?: CacheServices
  installedPlugins?: readonly PluginDefinition[]
  pluginUploads?: PluginUploadStore | null
  uploadProblems?: readonly UploadProblem[]
  /** Silences Better-Auth's own logging, for tests. */
  quiet?: boolean
  requestReload?: () => void
}

/**
 * Reads the active plugin list. A corrupt value is logged and treated as no plugins, because the admin
 * has to stay reachable for someone to fix it. A failing query does throw: the database is unusable.
 */
async function readActivePlugins(handle: DatabaseHandle) {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'plugins.active'))
  if (!row) return []
  const parsed = settingsSchemas['plugins.active'].safeParse(row.value)
  if (parsed.success) return parsed.data
  console.error('[plugins] Ignoring the invalid plugins.active setting')
  return []
}

/**
 * Plugins declare taxonomies in code, while terms need a row to point at. Existing rows are left alone,
 * so a site owner's renames survive restarts.
 */
async function syncPluginTaxonomies(handle: DatabaseHandle, content: ContentRegistry) {
  const { db, schema } = commonQueries(handle)
  for (const taxonomy of content.listTaxonomies()) {
    await db.insert(schema.taxonomies).values(taxonomy).onConflictDoNothing()
  }
}

export async function createRuntime(options: RuntimeOptions): Promise<Runtime> {
  const {
    handle,
    config,
    media = { storage: null, images: null },
    cache = { store: null, ttlSeconds: DEFAULT_CACHE_TTL_SECONDS },
    installedPlugins = [],
    pluginUploads = null,
    uploadProblems = [],
    quiet = false,
    requestReload = () => {},
  } = options

  const content = createContentRegistry()
  const hooks = createHookEngine({
    validators: createCoreValidators(content),
    asyncContext: new AsyncLocalStorage<number>(),
  })
  const plugins = createPluginHost({ hooks, content })

  const statuses = await plugins.load({
    installed: installedPlugins,
    active: await readActivePlugins(handle),
  })
  for (const status of statuses) {
    if (status.state !== 'active') {
      console.error(`[plugins] ${status.slug} is ${status.state}: ${status.message}`)
    }
  }

  await syncPluginTaxonomies(handle, content)

  return {
    handle,
    config,
    media,
    cache,
    auth: createAuth({ handle, config, quiet, socialSignIn: plugins.socialSignIn() }),
    hooks,
    content,
    plugins,
    installedPlugins,
    pluginUploads,
    uploadProblems,
    requestReload,
  }
}

const DEFAULT_RELOAD_CHECK_MS = 30_000

async function pluginsChangedAt(handle: DatabaseHandle): Promise<number | null> {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ updatedAt: schema.settings.updatedAt })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'plugins.active'))
  return row?.updatedAt.getTime() ?? null
}

export interface RuntimeHolderOptions {
  /** How often to look for a change made elsewhere, such as in another Worker isolate. */
  checkIntervalMs?: number
  now?: () => number
}

/**
 * Owns the current runtime, and swaps it when the active plugins change. Plugins are wired in at build
 * time, and a change can be made by another Worker isolate or replica with no way to notify this one, so
 * each checks the setting's timestamp every so often. The isolate handling the change reloads at once.
 *
 * Requests in flight finish on the old runtime. If a rebuild fails, the working runtime stays in place
 * and the rebuild is tried again at the next check, because a bad plugin must not take the site down.
 */
export function createRuntimeHolder(
  build: (requestReload: () => void) => Promise<Runtime>,
  options: RuntimeHolderOptions = {},
): () => Promise<Runtime> {
  const { checkIntervalMs = DEFAULT_RELOAD_CHECK_MS, now = Date.now } = options
  let current: Promise<Runtime> | undefined
  let builtFor: number | null = null
  let nextCheck = 0
  let reloadRequested = false
  // Asked for here, as when a plugin is uploaded or removed: the installed set changed, though the
  // active list may not have, so the rebuild happens whatever the setting's timestamp says.
  let forced = false
  const requestReload = () => {
    reloadRequested = true
    forced = true
  }

  return async () => {
    if (!current) {
      current = build(requestReload).then(async (runtime) => {
        builtFor = await pluginsChangedAt(runtime.handle)
        nextCheck = now() + checkIntervalMs
        return runtime
      })
      // Don't keep a failed start, or one database blip would break this isolate until it's recycled.
      current.catch(() => {
        current = undefined
      })
      return current
    }

    const runtime = await current
    if (!reloadRequested && now() < nextCheck) return runtime
    // Set before any await, so simultaneous requests don't all start a rebuild.
    reloadRequested = false
    const force = forced
    forced = false
    nextCheck = now() + checkIntervalMs

    try {
      const changedAt = await pluginsChangedAt(runtime.handle)
      if (changedAt === builtFor && !force) return runtime
      const next = await build(requestReload)
      builtFor = changedAt
      current = Promise.resolve(next)
      runtime.plugins.dispose().catch((error: unknown) => {
        console.error('[plugins] Could not shut down the previous plugins', error)
      })
      return next
    } catch (error) {
      console.error('[plugins] Could not reload plugins. Staying on the current set.', error)
      return runtime
    }
  }
}
