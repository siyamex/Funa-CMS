import { fileURLToPath } from 'node:url'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { DatabaseHandle } from './adapters/types'

export const migrationsFolder = (dialect: DatabaseHandle['dialect']): string =>
  fileURLToPath(new URL(`../drizzle/${dialect}`, import.meta.url))

/**
 * Applies pending migrations. Needs filesystem access, so it runs from the CLI or a deploy step,
 * never from inside a Worker. Each driver's migrator expects its concrete database type, while
 * handles expose the common base type, so the casts below only narrow back to what the adapter built.
 */
export async function migrateDatabase(handle: DatabaseHandle): Promise<void> {
  const config = { migrationsFolder: migrationsFolder(handle.dialect) }
  switch (handle.driver) {
    case 'libsql': {
      const { migrate } = await import('drizzle-orm/libsql/migrator')
      await migrate(handle.db as unknown as LibSQLDatabase<Record<string, never>>, config)
      return
    }
    case 'd1': {
      const { migrate } = await import('drizzle-orm/d1/migrator')
      await migrate(handle.db as unknown as DrizzleD1Database<Record<string, never>>, config)
      return
    }
    case 'postgres': {
      const { migrate } = await import('drizzle-orm/postgres-js/migrator')
      await migrate(handle.db as unknown as PostgresJsDatabase<Record<string, never>>, config)
      return
    }
  }
}
