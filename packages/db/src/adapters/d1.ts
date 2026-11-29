import { drizzle } from 'drizzle-orm/d1'
import * as schema from '../schema/sqlite'
import type { SqliteHandle } from './types'

/**
 * Wraps a Cloudflare D1 binding. D1 always enforces foreign keys and manages its own journal, so no
 * PRAGMAs are needed. Apply migrations at deploy time with `wrangler d1 migrations apply`, because
 * a Worker has no filesystem to read them from.
 */
export function createD1Database(binding: D1Database): SqliteHandle {
  return {
    dialect: 'sqlite',
    driver: 'd1',
    db: drizzle(binding, { schema }),
    schema,
    interactiveTransactions: false,
    close: async () => {},
  }
}
