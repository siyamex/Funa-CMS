import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@funa-cms/shared'
import { createClient } from '@libsql/client'
import { sql } from 'drizzle-orm'
import { createLibsqlDatabase } from '../src/adapters/libsql'
import type {
  PostgresDatabase,
  PostgresHandle,
  SqliteDatabase,
  SqliteHandle,
} from '../src/adapters/types'
import { connect, detectDriver } from '../src/connect'
import { migrateDatabase } from '../src/migrate'
import { type Engine, removeDir, startEngine } from './engines'

const ROWS = 2000

const seedFeed = async (
  insert: (rows: Record<string, unknown>[]) => PromiseLike<unknown>,
  authorId: string,
) => {
  const batch: Record<string, unknown>[] = []
  for (let i = 0; i < ROWS; i += 1) {
    batch.push({
      authorId,
      type: i % 2 ? 'post' : 'page',
      slug: `slug-${i}`,
      status: i % 5 ? 'published' : 'draft',
      publishedAt: new Date(1_700_000_000_000 + i * 1000),
      meta: { sku: `sku-${i}` },
    })
    if (batch.length === 200) await insert(batch.splice(0))
  }
  if (batch.length) await insert(batch)
}

describe('postgres specifics', () => {
  let engine: Engine
  let db: PostgresDatabase
  let schema: PostgresHandle['schema']

  const plan = async (query: string) => {
    const rows = await db.execute(sql.raw(`EXPLAIN ${query}`))
    return (rows as unknown as Record<string, string>[]).map((r) => r['QUERY PLAN']).join('\n')
  }

  beforeAll(async () => {
    engine = await startEngine('postgres')
    const handle = engine.handle as PostgresHandle
    db = handle.db
    schema = handle.schema
    const [user] = await db.insert(schema.users).values({ name: 'A', email: 'a@b.io' }).returning()
    await seedFeed((rows) => db.insert(schema.posts).values(rows as never), user?.id ?? '')
    await db.execute(sql`ANALYZE posts`)
  }, 60_000)

  afterAll(() => engine.stop())

  test('JSON is stored as real jsonb objects, not double-encoded strings', async () => {
    const rows = await db.execute(
      sql`select jsonb_typeof(content_ast) a, jsonb_typeof(meta) m, meta->>'sku' sku from posts limit 1`,
    )
    const [row] = rows as unknown as { a: string; m: string; sku: string }[]
    expect(row?.a).toBe('object')
    expect(row?.m).toBe('object')
    expect(row?.sku).toStartWith('sku-')
  })

  test('the feed reads in index order without a sort step', async () => {
    const query = `SELECT id FROM posts WHERE type = 'post' AND status = 'published' ORDER BY published_at DESC, id DESC LIMIT 10`
    const result = await plan(query)
    expect(result).toContain('posts_feed_idx')
    expect(result).toContain('Backward')
    expect(result).not.toContain('Sort')
  })

  test('meta containment uses the GIN index, so no EAV table is needed', async () => {
    const query = `SELECT id FROM posts WHERE meta @> '{"sku":"sku-7"}'`
    expect(await plan(query)).toContain('posts_meta_gin_idx')
    const rows = await db.execute(sql.raw(query))
    expect((rows as unknown as unknown[]).length).toBe(1)
  })

  test('the immutability error is a recognizable integrity violation', async () => {
    const [user] = await db.select().from(schema.users).limit(1)
    const [post] = await db.select().from(schema.posts).limit(1)
    const version = 1
    await db.insert(schema.revisions).values({
      postId: post?.id ?? '',
      version,
      kind: 'snapshot',
      title: 't',
      contentAst: { type: 'doc', content: [] },
      authorId: user?.id ?? null,
    })
    let message = ''
    try {
      await db.execute(sql`update revisions set title = 'x'`)
    } catch (error) {
      const cause = (error as { cause?: Error }).cause
      message = cause?.message ?? (error as Error).message
    }
    expect(message).toContain('revisions are immutable')
  })
})

describe('libsql specifics', () => {
  let engine: Engine
  let db: SqliteDatabase
  let schema: SqliteHandle['schema']

  const plan = async (query: string) => {
    const rows = await db.all<{ detail: string }>(sql.raw(`EXPLAIN QUERY PLAN ${query}`))
    return rows.map((r) => r.detail).join('\n')
  }

  beforeAll(async () => {
    engine = await startEngine('libsql')
    const handle = engine.handle as SqliteHandle
    db = handle.db
    schema = handle.schema
    const [user] = await db.insert(schema.users).values({ name: 'A', email: 'a@b.io' }).returning()
    await seedFeed((rows) => db.insert(schema.posts).values(rows as never), user?.id ?? '')
  }, 60_000)

  afterAll(() => engine.stop())

  test('the feed reads in index order without a sort step', async () => {
    const result = await plan(
      `SELECT id FROM posts WHERE type = 'post' AND status = 'published' ORDER BY published_at DESC, id DESC LIMIT 10`,
    )
    expect(result).toContain('posts_feed_idx')
    expect(result).not.toContain('TEMP B-TREE')
  })

  test.each([
    ['slug lookup', `SELECT id FROM posts WHERE slug = 'slug-1'`, 'posts_'],
    [
      'scheduler poll',
      `SELECT id FROM posts WHERE status = 'scheduled' AND published_at <= 1`,
      'posts_scheduled_idx',
    ],
    [
      'term archive',
      `SELECT post_id FROM term_relationships WHERE term_id = 'x'`,
      'term_relationships_term_idx',
    ],
  ])('%s uses an index', async (_label, query, index) => {
    expect(await plan(query)).toContain(index)
  })

  test('malformed JSON written behind the ORM is rejected', async () => {
    const write = db.run(sql`update posts set meta = 'not json'`)
    await expect(Promise.resolve(write)).rejects.toThrow()
  })
})

describe('libsql connection pool', () => {
  let dir: string
  let url: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'of pool '))
    url = `file:${join(dir, 'pool.db')}`
  })

  afterAll(() => removeDir(dir))

  test('every pooled connection gets the busy timeout, foreign keys and WAL', async () => {
    const handle = await createLibsqlDatabase({ url, busyTimeoutMs: 4321 })
    await handle.close()

    // The same options the adapter uses, on a client whose transaction forces a second connection.
    const client = createClient({ url, timeout: 4321 })
    const held = await client.transaction('read')
    const second = await client.execute('PRAGMA busy_timeout')
    const foreignKeys = await client.execute('PRAGMA foreign_keys')
    const journal = await client.execute('PRAGMA journal_mode')
    await held.commit()
    client.close()

    expect(second.rows[0]?.['timeout']).toBe(4321)
    expect(foreignKeys.rows[0]?.['foreign_keys']).toBe(1)
    expect(journal.rows[0]?.['journal_mode']).toBe('wal')
  })

  test('concurrent writers wait for the lock rather than failing with SQLITE_BUSY', async () => {
    const handle = await createLibsqlDatabase({ url })
    await migrateDatabase(handle)
    const { db, schema } = handle as SqliteHandle
    const [user] = await db.insert(schema.users).values({ name: 'A', email: 'p@b.io' }).returning()

    const inTransaction = Array.from({ length: 8 }, (_, i) =>
      db.transaction(async (tx) => {
        await tx.insert(schema.posts).values({ authorId: user?.id ?? '', slug: `tx-${i}` })
        await Bun.sleep(10)
        await tx.insert(schema.posts).values({ authorId: user?.id ?? '', slug: `tx-${i}-b` })
      }),
    )
    const plain = Array.from({ length: 50 }, (_, i) =>
      db.insert(schema.posts).values({ authorId: user?.id ?? '', slug: `plain-${i}` }),
    )
    await Promise.all([...inTransaction, ...plain])

    expect((await db.select().from(schema.posts)).length).toBe(66)
    await handle.close()
  })

  test('the event loop keeps running and reads proceed while a transaction holds the lock', async () => {
    const handle = await createLibsqlDatabase({ url })
    const { db, schema } = handle as SqliteHandle
    const [user] = await db.select().from(schema.users).limit(1)
    const started = performance.now()

    let readRows = -1
    await db.transaction(async (tx) => {
      await tx.insert(schema.posts).values({ authorId: user?.id ?? '', slug: 'open-tx' })
      // A read on another connection sees the last committed state rather than blocking.
      readRows = (await db.select().from(schema.posts)).length
      await Bun.sleep(20)
    })

    expect(readRows).toBe(66)
    expect(performance.now() - started).toBeLessThan(2000)
    await handle.close()
  })

  test('a failed transaction rolls back and releases the lock', async () => {
    const handle = await createLibsqlDatabase({ url })
    const { db, schema } = handle as SqliteHandle
    const [user] = await db.select().from(schema.users).limit(1)
    const authorId = user?.id ?? ''

    const failing = db.transaction(async (tx) => {
      await tx.insert(schema.posts).values({ authorId, slug: 'rolled-back' })
      throw new Error('boom')
    })
    await expect(failing).rejects.toThrow('boom')

    await db.insert(schema.posts).values({ authorId, slug: 'after-failure' })
    const slugs = (await db.select().from(schema.posts)).map((p) => p.slug)
    expect(slugs).toContain('after-failure')
    expect(slugs).not.toContain('rolled-back')
    await handle.close()
  })

  test('writing through `db` inside a transaction fails clearly rather than hanging', async () => {
    const handle = await createLibsqlDatabase({ url, busyTimeoutMs: 100 })
    const { db, schema } = handle as SqliteHandle
    const [user] = await db.select().from(schema.users).limit(1)
    const misuse = db.transaction(async () => {
      await db.insert(schema.posts).values({ authorId: user?.id ?? '', slug: 'wrong-handle' })
    })
    const error = await misuse.catch((failure: Error & { cause?: Error }) => failure)
    expect((error as Error & { cause?: Error }).cause?.message).toContain('rather than `tx`')

    // The lock is free again afterwards.
    await db.insert(schema.posts).values({ authorId: user?.id ?? '', slug: 'still-works' })
    await handle.close()
  })

  test('foreign keys are still enforced after a transaction', async () => {
    const handle = await createLibsqlDatabase({ url })
    const { db, schema } = handle as SqliteHandle
    await db.transaction(async () => {})
    await expect(
      Promise.resolve(db.insert(schema.posts).values({ authorId: newId(), slug: 'orphan' })),
    ).rejects.toThrow()
    await handle.close()
  })
})

describe('d1 specifics', () => {
  let engine: Engine

  beforeAll(async () => {
    engine = await startEngine('d1')
  }, 60_000)

  afterAll(() => engine.stop())

  test('the handle reports that interactive transactions are unavailable, and D1 agrees', async () => {
    expect(engine.handle.interactiveTransactions).toBe(false)
    const { db } = engine.handle as SqliteHandle
    await expect(Promise.resolve(db.transaction(async () => {}))).rejects.toThrow()
  })

  test('the immutability triggers survive the D1 migrator', async () => {
    const { db } = engine.handle as SqliteHandle
    const rows = await db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'trigger' order by name`,
    )
    expect(rows.map((r) => r.name)).toEqual(['revisions_immutable', 'revisions_immutable_author'])
  })
})

describe('connect', () => {
  test.each([
    ['file:./x.db', 'libsql'],
    [':memory:', 'libsql'],
    ['libsql://a.turso.io', 'libsql'],
    ['https://a.turso.io', 'libsql'],
    ['postgres://u:p@h/d', 'postgres'],
    ['postgresql://u:p@h/d', 'postgres'],
    ['POSTGRES://u:p@h/d', 'postgres'],
  ])('%s uses %s', (url, driver) => {
    expect(detectDriver(url)).toBe(driver as 'libsql' | 'postgres')
  })

  test.each(['mysql://root:s3cret@host/db', 'not a url', ''])(
    'rejects "%s" without echoing credentials',
    (url) => {
      let message = ''
      try {
        detectDriver(url)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toContain('Use file:, libsql: or postgres:')
      expect(message).not.toContain('s3cret')
    },
  )

  test('opens a libSQL database from a URL', async () => {
    const handle = await connect({ url: ':memory:' })
    expect(handle.driver).toBe('libsql')
    await handle.close()
  })
})
