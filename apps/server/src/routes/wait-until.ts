import type { Context } from 'hono'
import type { AppEnv } from '../middleware'

/** Workers need `waitUntil` for work that outlives the response. Bun has no execution context. */
export function waitUntilFor(c: Context<AppEnv>): ((work: Promise<unknown>) => void) | undefined {
  try {
    const { executionCtx } = c
    return (work) => executionCtx.waitUntil(work)
  } catch {
    return undefined
  }
}
