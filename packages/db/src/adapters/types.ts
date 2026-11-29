import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import type * as postgresSchema from '../schema/postgres'
import type * as sqliteSchema from '../schema/sqlite'

export type SqliteDatabase = BaseSQLiteDatabase<'async', unknown, typeof sqliteSchema>
export type PostgresDatabase = PgDatabase<PgQueryResultHKT, typeof postgresSchema>

interface HandleBase {
  /**
   * False on D1, which rejects `BEGIN`. There, atomic multi-statement writes have to go through
   * `db.batch()`, so the service layer must branch on this rather than call `db.transaction()`.
   */
  interactiveTransactions: boolean
  /** Releases the underlying connections. Does nothing for bindings owned by the platform. */
  close(): Promise<void>
}

export interface SqliteHandle extends HandleBase {
  dialect: 'sqlite'
  driver: 'libsql' | 'd1'
  db: SqliteDatabase
  schema: typeof sqliteSchema
}

export interface PostgresHandle extends HandleBase {
  dialect: 'postgres'
  driver: 'postgres'
  db: PostgresDatabase
  schema: typeof postgresSchema
}

export type DatabaseHandle = SqliteHandle | PostgresHandle
