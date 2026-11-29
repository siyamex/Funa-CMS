import { fromRepoRoot } from '@funa-cms/db/local-url'
import { RedisClient } from 'bun'
import { parseCacheEnv } from '../cache/config'
import { createMemoryStore, createRedisStore } from '../cache/store'
import { parseStorageEnv } from '../media/config'
import { createLocalStorage, DEFAULT_MEDIA_DIR } from '../media/storage-local'
import { createS3Storage } from '../media/storage-s3'
import type { CacheServices, MediaServices } from '../runtime'
import { MAX_IMAGE_PIXELS } from '../services/media'

/** The cache and file services on Bun, chosen from the environment. Shared by the server and the CLI. */

/**
 * In memory for a single server. Several replicas need Redis to share entries, though memory stays
 * correct with replicas too: freshness is checked against the database either way.
 */
export function bunCacheServices(env: Record<string, string | undefined>): CacheServices {
  const choice = parseCacheEnv(env)
  const useRedis = choice.kind === 'redis' || (choice.kind === 'unset' && choice.redisUrl)
  const store =
    choice.kind === 'none'
      ? null
      : useRedis && choice.redisUrl
        ? createRedisStore(new RedisClient(choice.redisUrl))
        : createMemoryStore({ maxBytes: choice.memoryBytes })
  console.log(`Cache: ${store?.kind ?? 'off'}`)
  return { store, ttlSeconds: choice.ttlSeconds }
}

/** Files go to the local disk unless S3 is configured. Images are resized with sharp. */
export async function bunMediaServices(
  env: Record<string, string | undefined>,
): Promise<MediaServices> {
  const choice = parseStorageEnv(env)
  const storage =
    choice.kind === 's3'
      ? createS3Storage(choice.options)
      : // Beside the default database, whichever folder the server is started from.
        createLocalStorage(fromRepoRoot(choice.dir ?? DEFAULT_MEDIA_DIR))

  let images: MediaServices['images'] = null
  try {
    const { createSharpProcessor } = await import('../media/sharp')
    images = createSharpProcessor({ maxPixels: MAX_IMAGE_PIXELS })
  } catch (error) {
    // sharp ships a native binary per platform. Without one, uploads work but aren't resized.
    console.error('[media] sharp could not be loaded, so images will not be resized.', error)
  }
  console.log(`Media storage: ${storage.provider}`)
  return { storage, images }
}
