import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import * as schema from '../schema/sqlite'
import { gateLocalWrites } from './libsql-write-gate'
import type { SqliteHandle } from './types'

export interface LibsqlOptions {
  /** `file:path`, `:memory:`, or a hosted `libsql://` / `https://` URL. */
  url: string
  authToken?: string | undefined
  /** How long a local writer waits for a lock before failing. Defaults to 5 seconds. */
  busyTimeoutMs?: number
}

const DEFAULT_BUSY_TIMEOUT_MS = 5000

export async function createLibsqlDatabase(options: LibsqlOptions): Promise<SqliteHandle> {
  const { url, authToken, busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS } = options

  // The client pools local connections, so a `PRAGMA busy_timeout` would reach only one of them.
  // `timeout` is applied to each connection as it opens. libSQL enforces foreign keys by default.
  const remoteOrLocal = createClient({
    url,
    timeout: busyTimeoutMs,
    ...(authToken ? { authToken } : {}),
  })

  // Hosted databases go over the network and never block the JS thread, so only local ones need this.
  const isLocal = remoteOrLocal.protocol === 'file'
  const client = isLocal ? gateLocalWrites(remoteOrLocal, busyTimeoutMs) : remoteOrLocal

  // WAL is stored in the database file, so setting it on one connection covers them all. It lets
  // readers proceed during a write, which the default rollback journal does not.
  if (url.startsWith('file:')) await client.execute('PRAGMA journal_mode = WAL')

  return {
    dialect: 'sqlite',
    driver: 'libsql',
    db: drizzle(client, { schema }),
    schema,
    interactiveTransactions: true,
    close: async () => client.close(),
  }
}
