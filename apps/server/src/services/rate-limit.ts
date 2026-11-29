import type { CommonQueries } from '@funa-cms/db/common'
import { sql } from 'drizzle-orm'
import { ApiError } from '../errors'

export interface RateLimitRule {
  windowMs: number
  max: number
}

/**
 * Counts one request against `key`, and refuses it once the window's allowance is used. It's one atomic
 * upsert, so requests arriving together can't all read the same count and slip through. The counters
 * share Better-Auth's table, so they hold across Worker isolates and server replicas.
 */
export async function consumeRateLimit(
  { db, schema }: CommonQueries,
  key: string,
  { windowMs, max }: RateLimitRule,
): Promise<void> {
  const now = Date.now()
  const { rateLimits } = schema
  const windowHasPassed = sql`${rateLimits.lastRequest} <= ${now - windowMs}`
  const [row] = await db
    .insert(rateLimits)
    .values({ key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${windowHasPassed} then 1 else ${rateLimits.count} + 1 end`,
        lastRequest: sql`case when ${windowHasPassed} then ${now} else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count, lastRequest: rateLimits.lastRequest })

  if (row && row.count > max) {
    const retryAfter = Math.max(1, Math.ceil((row.lastRequest + windowMs - now) / 1000))
    throw new ApiError(429, 'rate_limited', 'Too many requests. Try again shortly.', { retryAfter })
  }
}
