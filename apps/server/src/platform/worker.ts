import { createD1Database } from '@funa-cms/db/adapters/d1'
import { type AppType, createApp } from '../app'
import { parseCacheEnv } from '../cache/config'
import { createKvStore, createMemoryStore, type KvLike } from '../cache/store'
import { withClientIp } from '../client-ip'
import { ConfigError, parseConfig } from '../config'
import { parseStorageEnv } from '../media/config'
import { createCloudflareImagesProcessor, type ImagesBindingLike } from '../media/images'
import { createR2Storage, type R2BucketLike } from '../media/storage-r2'
import { createS3Storage } from '../media/storage-s3'
import { installedPlugins } from '../plugins'
import type { AdminAssets } from '../routes/admin-app'
import {
  type CacheServices,
  createRuntime,
  createRuntimeHolder,
  type MediaServices,
  type Runtime,
} from '../runtime'
import { runScheduledTasks } from '../services/scheduler'
import { createHttpSiteRenderer } from '../site-renderer'

export interface Env {
  DB: D1Database
  /** An R2 bucket for uploads. Without it, set MEDIA_STORAGE=s3 and the S3_* variables. */
  MEDIA_BUCKET?: R2Bucket
  /** The Cloudflare Images binding, which makes resized copies. Without it, images aren't resized. */
  IMAGES?: ImagesBinding
  /** The built admin, from `[assets]` in wrangler.toml. */
  ASSETS?: Fetcher
  /**
   * The website Worker (apps/site), as a service binding. Readers' requests for anything that isn't
   * the API, the admin or media go there. Without it, those addresses are 404s.
   */
  SITE?: Fetcher
  /** A KV namespace shared by every isolate. Without it, each isolate caches in its own memory. */
  CACHE?: KVNamespace
  CACHE_STORE?: string
  CACHE_MEMORY_MB?: string
  CACHE_TTL_SECONDS?: string
  AUTH_SECRET?: string
  BASE_URL?: string
  TRUSTED_ORIGINS?: string
  ALLOW_REGISTRATION?: string
  SETUP_TOKEN?: string
  MEDIA_MAX_UPLOAD_MB?: string
  MEDIA_PUBLIC_URL?: string
  MEDIA_STORAGE?: string
  S3_ENDPOINT?: string
  S3_BUCKET?: string
  S3_REGION?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  S3_FORCE_PATH_STYLE?: string
}

function workerMediaServices(env: Env): MediaServices {
  const choice = parseStorageEnv(env as unknown as Record<string, unknown>)
  if (choice.kind === 'local') {
    throw new ConfigError('MEDIA_STORAGE=local is not available on Workers, which have no disk')
  }
  const storage =
    choice.kind === 's3'
      ? createS3Storage(choice.options)
      : env.MEDIA_BUCKET
        ? createR2Storage(env.MEDIA_BUCKET as unknown as R2BucketLike)
        : null
  const images = env.IMAGES
    ? createCloudflareImagesProcessor(env.IMAGES as unknown as ImagesBindingLike)
    : null
  return { storage, images }
}

/** A Worker isolate has 128 MB for everything, so its own cache stays small. */
const MAX_ISOLATE_CACHE_BYTES = 16 * 1024 * 1024

function workerCacheServices(env: Env): CacheServices {
  const choice = parseCacheEnv(env as unknown as Record<string, unknown>)
  if (choice.kind === 'redis') {
    throw new ConfigError(
      'CACHE_STORE=redis is not available on Workers. Bind a KV namespace as CACHE.',
    )
  }
  const store =
    choice.kind === 'none'
      ? null
      : choice.kind === 'unset' && env.CACHE
        ? createKvStore(env.CACHE as unknown as KvLike)
        : createMemoryStore({ maxBytes: Math.min(choice.memoryBytes, MAX_ISOLATE_CACHE_BYTES) })
  return { store, ttlSeconds: choice.ttlSeconds }
}

/** The admin build, through the static assets binding in wrangler.toml. */
function workerAdminAssets(env: Env): AdminAssets | null {
  const assets = env.ASSETS
  if (!assets) return null
  return {
    async get(path) {
      // Assets are laid out as they're served: the build sits in an `admin` folder.
      const response = await assets.fetch(new Request(`https://assets.invalid/admin/${path}`))
      if (response.status === 404) {
        await response.body?.cancel()
        return null
      }
      if (!response.ok) throw new Error(`Static assets answered ${response.status} for ${path}`)
      return response
    },
  }
}

/**
 * The website, reached through the SITE service binding: a direct call to the other Worker, so only
 * the path and query matter, not the host.
 */
function workerSite(env: Env) {
  const binding = env.SITE
  if (!binding) return null
  return createHttpSiteRenderer('https://site.internal', (input, init) =>
    binding.fetch(new Request(input, init)),
  )
}

let site: { app: AppType; getRuntime: () => Promise<Runtime> } | undefined

/**
 * Built on the first request and reused for the life of the isolate. It can't happen at global scope,
 * because Workers provide `env` per request and forbid timers during startup.
 */
function siteFor(env: Env) {
  if (site) return site

  const config = parseConfig(env as unknown as Record<string, unknown>)
  const media = workerMediaServices(env)
  const cache = workerCacheServices(env)
  const getRuntime = createRuntimeHolder((requestReload) =>
    createRuntime({
      handle: createD1Database(env.DB),
      config,
      media,
      cache,
      installedPlugins,
      requestReload,
    }),
  )
  site = {
    app: createApp({
      config,
      getRuntime,
      adminAssets: workerAdminAssets(env),
      site: workerSite(env),
    }),
    getRuntime,
  }
  return site
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // Set by Cloudflare's edge and can't be forged by the client.
    const ip = request.headers.get('cf-connecting-ip')
    return siteFor(env).app.fetch(withClientIp(request, ip), env, ctx)
  },

  /** Runs on the Cron Trigger in wrangler.toml. */
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const run = siteFor(env)
      .getRuntime()
      .then((runtime) => runScheduledTasks(runtime, { waitUntil: (work) => ctx.waitUntil(work) }))
    ctx.waitUntil(run)
  },
} satisfies ExportedHandler<Env>
