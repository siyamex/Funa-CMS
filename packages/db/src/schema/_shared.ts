import { type SQL, sql } from 'drizzle-orm'

/**
 * Raw SQL fragments used by CHECK constraints and partial indexes in both dialects.
 *
 * Columns stay unqualified on purpose. drizzle-kit rebuilds SQLite tables through a temporary
 * `__new_<table>` when altering them, and a `"posts"."status"` reference would break there.
 * Every value passed in is a compile-time constant from `@funa-cms/shared`, never user input.
 */
const quote = (value: string): string => `'${value.replaceAll("'", "''")}'`

export const oneOf = (column: string, values: readonly string[]): SQL =>
  sql.raw(`"${column}" in (${values.map(quote).join(', ')})`)

export const raw = (expression: string): SQL => sql.raw(expression)

export const notSelfReference = (column: string): SQL =>
  sql.raw(`"${column}" is null or "${column}" <> "id"`)

export const publishedAtRequired: SQL = sql.raw(
  `"status" not in ('published', 'scheduled') or "published_at" is not null`,
)

export const revisionPayloadValid: SQL = sql.raw(
  `("kind" = 'snapshot' and "content_ast" is not null and "content_patch" is null) or ` +
    `("kind" = 'diff' and "content_patch" is not null and "content_ast" is null)`,
)
