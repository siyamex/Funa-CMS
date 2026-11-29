import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import type { SqliteDatabase, SqliteHandle } from '../src/adapters/types'
import { startEngine } from './engines'

const folder = fileURLToPath(new URL('../drizzle/sqlite', import.meta.url))
const migrations = readdirSync(folder)
  .filter((file) => file.endsWith('.sql'))
  .map((file) => ({ file, text: readFileSync(join(folder, file), 'utf8') }))

describe('SQLite migrations', () => {
  /**
   * drizzle-kit rebuilds a SQLite table for changes such as a new CHECK value. On D1 foreign keys can't
   * be switched off, so the DROP TABLE in a rebuild cascades and deletes every child row. Rebuilding
   * `posts` would wipe all revisions, comments and term links on a live site. If this fails, write that
   * migration by hand: add columns with ALTER TABLE, or copy the child tables too.
   */
  test.each(migrations)('$file never rebuilds or drops a table', ({ text }) => {
    expect(text).not.toMatch(/DROP TABLE|__new_/i)
  })

  test('there are migrations to check', () => {
    expect(migrations.length).toBeGreaterThan(0)
  })
})

describe('why the rule above exists', () => {
  test('dropping a parent table on D1 deletes its children, even with foreign keys "off"', async () => {
    const engine = await startEngine('d1', { migrate: false })
    const db = (engine.handle as SqliteHandle).db as SqliteDatabase
    const run = (statement: string) => db.run(sql.raw(statement))
    try {
      await run('CREATE TABLE parent (id INTEGER PRIMARY KEY)')
      await run(
        'CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) ON DELETE CASCADE)',
      )
      await run('INSERT INTO parent VALUES (1)')
      await run('INSERT INTO child VALUES (1, 1)')

      await run('PRAGMA foreign_keys=OFF')
      await run('CREATE TABLE new_parent (id INTEGER PRIMARY KEY)')
      await run('INSERT INTO new_parent SELECT id FROM parent')
      await run('DROP TABLE parent')
      await run('ALTER TABLE new_parent RENAME TO parent')

      const rows = await db.all<{ n: number }>(sql.raw('SELECT count(*) AS n FROM child'))
      expect(rows[0]?.n).toBe(0)
    } finally {
      await engine.stop()
    }
  })
})
