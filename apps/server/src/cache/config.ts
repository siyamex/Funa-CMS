import { z } from 'zod'
import { ConfigError } from '../config'

const blank = (value: unknown) => (value === '' ? undefined : value)

export const DEFAULT_CACHE_TTL_SECONDS = 24 * 60 * 60
const MAX_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
const DEFAULT_MEMORY_MB = 64
const MAX_MEMORY_MB = 4096

const cacheEnvSchema = z.object({
  CACHE_STORE: z.preprocess(
    blank,
    z.enum(['memory', 'redis', 'none'], { error: 'must be memory, redis or none' }).optional(),
  ),
  REDIS_URL: z.preprocess(
    blank,
    z.url({ protocol: /^rediss?$/, error: 'must be a redis:// or rediss:// URL' }).optional(),
  ),
  CACHE_MEMORY_MB: z.preprocess(
    blank,
    z.coerce
      .number({ error: 'must be a number' })
      .int({ error: 'must be a whole number' })
      .min(1, { error: 'must be at least 1' })
      .max(MAX_MEMORY_MB, { error: `must be at most ${MAX_MEMORY_MB}` })
      .default(DEFAULT_MEMORY_MB),
  ),
  CACHE_TTL_SECONDS: z.preprocess(
    blank,
    z.coerce
      .number({ error: 'must be a number' })
      .int({ error: 'must be a whole number' })
      .min(60, { error: 'must be at least 60' })
      .max(MAX_CACHE_TTL_SECONDS, { error: `must be at most ${MAX_CACHE_TTL_SECONDS}` })
      .default(DEFAULT_CACHE_TTL_SECONDS),
  ),
})

export interface CacheChoice {
  /** `unset` leaves it to the platform: Redis when REDIS_URL is set on Bun, KV when bound on Workers. */
  kind: 'memory' | 'redis' | 'none' | 'unset'
  redisUrl: string | null
  memoryBytes: number
  /**
   * How long a store keeps an entry. Freshness doesn't depend on it, since tags decide that. It only
   * bounds how long unused entries take up room.
   */
  ttlSeconds: number
}

/** Errors name variables only, because REDIS_URL usually carries a password. */
export function parseCacheEnv(env: Record<string, unknown>): CacheChoice {
  const result = cacheEnvSchema.safeParse(env)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')} ${issue.message}`,
    )
    throw new ConfigError(`Invalid cache configuration:\n${problems.join('\n')}`)
  }
  const { CACHE_STORE, REDIS_URL, CACHE_MEMORY_MB, CACHE_TTL_SECONDS } = result.data
  if (CACHE_STORE === 'redis' && !REDIS_URL) {
    throw new ConfigError(
      'Invalid cache configuration:\n  REDIS_URL is required when CACHE_STORE is redis',
    )
  }
  return {
    kind: CACHE_STORE ?? 'unset',
    redisUrl: REDIS_URL ?? null,
    memoryBytes: CACHE_MEMORY_MB * 1024 * 1024,
    ttlSeconds: CACHE_TTL_SECONDS,
  }
}
