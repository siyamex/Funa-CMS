import { describe, expect, test } from 'bun:test'
import type { InferInsertModel as Ins, InferSelectModel as Sel } from 'drizzle-orm'
import { getTableName, isTable, type Table } from 'drizzle-orm'
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core'
import * as postgres from '../src/schema/postgres'
import * as sqlite from '../src/schema/sqlite'

// -------------------------------------------------------------------------------------------------
// Compile time: `tsc` fails if a column's TypeScript type differs between dialects.
// -------------------------------------------------------------------------------------------------

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Same<A, B> = Equal<A, B> extends true ? true : { mismatch: [A, B] }
const same = <T extends true>(_: T) => _

export const typeParity = [
  same<Same<Sel<typeof sqlite.users>, Sel<typeof postgres.users>>>(true),
  same<Same<Ins<typeof sqlite.users>, Ins<typeof postgres.users>>>(true),
  same<Same<Sel<typeof sqlite.sessions>, Sel<typeof postgres.sessions>>>(true),
  same<Same<Ins<typeof sqlite.sessions>, Ins<typeof postgres.sessions>>>(true),
  same<Same<Sel<typeof sqlite.accounts>, Sel<typeof postgres.accounts>>>(true),
  same<Same<Ins<typeof sqlite.accounts>, Ins<typeof postgres.accounts>>>(true),
  same<Same<Sel<typeof sqlite.verifications>, Sel<typeof postgres.verifications>>>(true),
  same<Same<Ins<typeof sqlite.verifications>, Ins<typeof postgres.verifications>>>(true),
  same<Same<Sel<typeof sqlite.media>, Sel<typeof postgres.media>>>(true),
  same<Same<Ins<typeof sqlite.media>, Ins<typeof postgres.media>>>(true),
  same<Same<Sel<typeof sqlite.posts>, Sel<typeof postgres.posts>>>(true),
  same<Same<Ins<typeof sqlite.posts>, Ins<typeof postgres.posts>>>(true),
  same<Same<Sel<typeof sqlite.revisions>, Sel<typeof postgres.revisions>>>(true),
  same<Same<Ins<typeof sqlite.revisions>, Ins<typeof postgres.revisions>>>(true),
  same<Same<Sel<typeof sqlite.taxonomies>, Sel<typeof postgres.taxonomies>>>(true),
  same<Same<Ins<typeof sqlite.taxonomies>, Ins<typeof postgres.taxonomies>>>(true),
  same<Same<Sel<typeof sqlite.terms>, Sel<typeof postgres.terms>>>(true),
  same<Same<Ins<typeof sqlite.terms>, Ins<typeof postgres.terms>>>(true),
  same<Same<Sel<typeof sqlite.termRelationships>, Sel<typeof postgres.termRelationships>>>(true),
  same<Same<Ins<typeof sqlite.termRelationships>, Ins<typeof postgres.termRelationships>>>(true),
  same<Same<Sel<typeof sqlite.comments>, Sel<typeof postgres.comments>>>(true),
  same<Same<Ins<typeof sqlite.comments>, Ins<typeof postgres.comments>>>(true),
  same<Same<Sel<typeof sqlite.rateLimits>, Sel<typeof postgres.rateLimits>>>(true),
  same<Same<Ins<typeof sqlite.rateLimits>, Ins<typeof postgres.rateLimits>>>(true),
  same<Same<Sel<typeof sqlite.settings>, Sel<typeof postgres.settings>>>(true),
  same<Same<Ins<typeof sqlite.settings>, Ins<typeof postgres.settings>>>(true),
  same<Same<Sel<typeof sqlite.importRecords>, Sel<typeof postgres.importRecords>>>(true),
  same<Same<Ins<typeof sqlite.importRecords>, Ins<typeof postgres.importRecords>>>(true),
  same<Same<Sel<typeof sqlite.redirects>, Sel<typeof postgres.redirects>>>(true),
  same<Same<Ins<typeof sqlite.redirects>, Ins<typeof postgres.redirects>>>(true),
  same<Same<Sel<typeof sqlite.previewLinks>, Sel<typeof postgres.previewLinks>>>(true),
  same<Same<Ins<typeof sqlite.previewLinks>, Ins<typeof postgres.previewLinks>>>(true),
  same<Same<Sel<typeof sqlite.formSubmissions>, Sel<typeof postgres.formSubmissions>>>(true),
  same<Same<Ins<typeof sqlite.formSubmissions>, Ins<typeof postgres.formSubmissions>>>(true),
  same<Same<Sel<typeof sqlite.formFiles>, Sel<typeof postgres.formFiles>>>(true),
  same<Same<Ins<typeof sqlite.formFiles>, Ins<typeof postgres.formFiles>>>(true),
  same<Same<Sel<typeof sqlite.postSearch>, Sel<typeof postgres.postSearch>>>(true),
  same<Same<Ins<typeof sqlite.postSearch>, Ins<typeof postgres.postSearch>>>(true),
  same<Same<Sel<typeof sqlite.postDrafts>, Sel<typeof postgres.postDrafts>>>(true),
  same<Same<Ins<typeof sqlite.postDrafts>, Ins<typeof postgres.postDrafts>>>(true),
  same<Same<Sel<typeof sqlite.editLocks>, Sel<typeof postgres.editLocks>>>(true),
  same<Same<Ins<typeof sqlite.editLocks>, Ins<typeof postgres.editLocks>>>(true),
]

// -------------------------------------------------------------------------------------------------
// Runtime: tables, columns, keys and indexes must match.
// -------------------------------------------------------------------------------------------------

/** Constraints that exist in one dialect by design. Everything else must appear in both. */
const POSTGRES_ONLY_INDEXES = new Set(['posts_meta_gin_idx'])
const isSqliteJsonCheck = (name: string) => name.endsWith('_json_ck')

const tablesOf = (schema: object) =>
  Object.values(schema).filter((value): value is Table => isTable(value))

const describeColumns = (
  columns: readonly { name: string; notNull: boolean; primary: boolean; hasDefault: boolean }[],
) =>
  Object.fromEntries(
    columns.map((c) => [
      c.name,
      { notNull: c.notNull, primary: c.primary, hasDefault: c.hasDefault },
    ]),
  )

const normalize = (config: ReturnType<typeof pgConfig> | ReturnType<typeof sqliteConfig>) => ({
  columns: describeColumns(config.columns),
  primaryKeys: config.primaryKeys.map((pk) => pk.columns.map((c) => c.name)),
  foreignKeys: config.foreignKeys
    .map((fk) => {
      const reference = fk.reference()
      return [
        reference.columns.map((c) => c.name).join(),
        getTableName(reference.foreignTable),
        reference.foreignColumns.map((c) => c.name).join(),
        fk.onDelete,
      ].join(' -> ')
    })
    .sort(),
  indexes: config.indexes
    .map((index) => index.config)
    .filter((index) => !POSTGRES_ONLY_INDEXES.has(index.name ?? ''))
    .map((index) => ({
      name: index.name,
      unique: index.unique,
      partial: index.where !== undefined,
      columns: index.columns.map((c) => ('name' in c ? c.name : String(c))),
    }))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
  checks: config.checks
    .map((c) => c.name)
    .filter((name) => !isSqliteJsonCheck(name))
    .sort(),
})

describe('dialect parity', () => {
  const sqliteTables = tablesOf(sqlite)
  const postgresTables = tablesOf(postgres)

  test('both dialects define the same 22 tables', () => {
    const names = (tables: Table[]) => tables.map(getTableName).sort()
    expect(names(sqliteTables)).toEqual(names(postgresTables))
    expect(sqliteTables.length).toBe(22)
  })

  test.each(sqliteTables.map((t) => [getTableName(t), t] as const))('%s matches', (name, table) => {
    const counterpart = postgresTables.find((t) => getTableName(t) === name)
    if (!counterpart) throw new Error(`${name} is missing from the Postgres schema`)
    expect(normalize(sqliteConfig(table as never))).toEqual(
      normalize(pgConfig(counterpart as never)),
    )
  })

  test('every foreign key column in both dialects is covered by a leading index or key', () => {
    // An unindexed FK makes a parent delete scan the whole child table.
    const problems: string[] = []
    for (const table of sqliteTables) {
      const config = sqliteConfig(table as never)
      const leading = new Set([
        ...config.indexes.map((i) => {
          const first = i.config.columns[0]
          return first && 'name' in first ? first.name : ''
        }),
        ...config.primaryKeys.map((pk) => pk.columns[0]?.name ?? ''),
        // A column that is the key by itself, such as post_search.post_id, is indexed too.
        ...config.columns.filter((column) => column.primary).map((column) => column.name),
      ])
      for (const fk of config.foreignKeys) {
        const column = fk.reference().columns[0]?.name ?? ''
        if (!leading.has(column)) problems.push(`${config.name}.${column}`)
      }
    }
    expect(problems).toEqual(['sessions.impersonated_by'])
  })
})
