import type { DatabaseHandle, SqliteDatabase } from './adapters/types'
import type * as schema from './schema/sqlite'

/**
 * The query surface shared by every engine, so services are written once.
 *
 * TypeScript cannot call methods on a union of Drizzle's two database types, but at runtime they share
 * `select`, `insert`, `update`, `delete` and `query`, and `test/parity.test.ts` proves the table types
 * are identical. Only those five are exposed here. Avoid terminal calls that exist on one dialect, such
 * as `.all()`, `.get()` or `.run()`: just `await` the query. The engine tests catch any that slip in.
 */
export type CommonDatabase = Pick<
  SqliteDatabase,
  'select' | 'insert' | 'update' | 'delete' | 'query'
>

export interface CommonQueries {
  db: CommonDatabase
  schema: typeof schema
}

export const commonQueries = (handle: DatabaseHandle): CommonQueries => ({
  db: handle.db as unknown as CommonDatabase,
  schema: handle.schema as unknown as typeof schema,
})

/**
 * Runs several writes as one unit: either all of them commit or none do. Returns each statement's
 * result, in order.
 *
 * `build` must only create the statements, using the database it is given. Nothing can branch on an
 * earlier result, because D1 has no interactive transactions and takes the whole list in one batch.
 * Use a uniqueness constraint when one write has to depend on another.
 */
export async function atomicWrite(
  handle: DatabaseHandle,
  build: (db: CommonDatabase) => readonly PromiseLike<unknown>[],
): Promise<unknown[]> {
  if (handle.dialect === 'sqlite') {
    // Both SQLite drivers have `batch`, which the shared base type doesn't declare.
    const db = handle.db as unknown as CommonDatabase & {
      batch(statements: readonly PromiseLike<unknown>[]): Promise<unknown[]>
    }
    return db.batch(build(db))
  }
  return handle.db.transaction(async (tx) => {
    const results: unknown[] = []
    for (const statement of build(tx as unknown as CommonDatabase)) results.push(await statement)
    return results
  })
}

export type ConstraintKind = 'unique' | 'foreign_key' | 'check'

export interface ConstraintViolation {
  kind: ConstraintKind
  /** Postgres gives the constraint's name, and SQLite the columns. Names contain the same words. */
  target: string
}

const POSTGRES_CODES: Record<string, ConstraintKind> = {
  '23505': 'unique',
  '23503': 'foreign_key',
  '23514': 'check',
}

const SQLITE_PATTERNS: readonly [RegExp, ConstraintKind][] = [
  [/UNIQUE constraint failed:?\s*([^:]*)/, 'unique'],
  [/FOREIGN KEY constraint failed()/, 'foreign_key'],
  [/CHECK constraint failed:?\s*([^:]*)/, 'check'],
]

/**
 * Recognizes a constraint failure from any engine. It reads only the driver's own error at the end of
 * the `cause` chain, because Drizzle's wrapper quotes the query's parameters, so a post titled "UNIQUE
 * constraint failed" would otherwise be mistaken for one.
 */
export function constraintViolation(error: unknown): ConstraintViolation | null {
  let root = error
  while (root instanceof Error && root.cause instanceof Error) root = root.cause
  if (!(root instanceof Error)) return null

  const { code, constraint_name: constraint } = root as Error & {
    code?: unknown
    constraint_name?: unknown
  }
  const postgresKind = typeof code === 'string' ? POSTGRES_CODES[code] : undefined
  if (postgresKind) {
    return {
      kind: postgresKind,
      target: typeof constraint === 'string' ? constraint : root.message,
    }
  }

  for (const [pattern, kind] of SQLITE_PATTERNS) {
    const match = pattern.exec(root.message)
    if (match) return { kind, target: match[1]?.trim() ?? '' }
  }
  return null
}
