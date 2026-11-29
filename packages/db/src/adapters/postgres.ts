import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../schema/postgres'
import type { PostgresHandle } from './types'

export interface PostgresOptions {
  url: string
  /** Pool size. Defaults to 10. */
  max?: number
  /** Set to false behind a transaction-mode pooler such as PgBouncer or Hyperdrive. */
  prepare?: boolean
}

export function createPostgresDatabase(options: PostgresOptions): PostgresHandle {
  const { url, max = 10, prepare = true } = options
  const client = postgres(url, {
    max,
    prepare,
    // Keep "already exists, skipping" notices from the migrator out of application logs.
    onnotice: () => {},
  })

  return {
    dialect: 'postgres',
    driver: 'postgres',
    db: drizzle(client, { schema }),
    schema,
    interactiveTransactions: true,
    close: () => client.end({ timeout: 5 }),
  }
}
