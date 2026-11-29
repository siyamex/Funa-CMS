import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DatabaseHandle } from '@funa-cms/db'
import { atomicWrite, commonQueries } from '@funa-cms/db/common'
import { type Engine, engineNames, startEngine } from '@funa-cms/db/testing'
import { bumpTags, invalidate, postTags, tagVersions } from '../src/cache/tags'

/** The tag SQL on its own, without a server, so every engine can run it cheaply. */
describe.each(engineNames)('%s', (name) => {
  let engine: Engine
  let handle: DatabaseHandle

  beforeAll(async () => {
    engine = await startEngine(name)
    handle = engine.handle
  })

  afterAll(async () => {
    await engine.stop()
  })

  test('tags start at zero and count up by one per bump', async () => {
    expect(await tagVersions(handle, ['a', 'b'])).toEqual({ a: 0, b: 0 })
    await invalidate(handle, ['a'])
    await invalidate(handle, ['a', 'b'])
    expect(await tagVersions(handle, ['a', 'b', 'c'])).toEqual({ a: 2, b: 1, c: 0 })
  })

  test('a tag listed twice in one bump moves once, which Postgres would otherwise refuse', async () => {
    await invalidate(handle, ['twice', 'twice'])
    expect(await tagVersions(handle, ['twice'])).toEqual({ twice: 1 })
  })

  test('a bump inside an atomic write commits with it, and is undone with it', async () => {
    const { schema } = commonQueries(handle)
    await atomicWrite(handle, (db) => [
      db.insert(schema.settings).values({ key: 'test.cache.one', value: 1 }),
      bumpTags(db, schema, ['batched']),
    ])
    expect(await tagVersions(handle, ['batched'])).toEqual({ batched: 1 })

    // The second insert breaks the primary key, so the whole write, bump included, must roll back.
    // Caught by hand: Bun's `rejects.toThrow()` never settles on this Postgres driver error, though the
    // promise itself rejects at once.
    const failure = await atomicWrite(handle, (db) => [
      bumpTags(db, schema, ['batched']),
      db.insert(schema.settings).values({ key: 'test.cache.one', value: 2 }),
    ]).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(await tagVersions(handle, ['batched'])).toEqual({ batched: 1 })
  })

  test('bumps from many requests at once are all counted', async () => {
    await Promise.all(Array.from({ length: 10 }, () => invalidate(handle, ['busy'])))
    expect(await tagVersions(handle, ['busy'])).toEqual({ busy: 10 })
  })

  test('nothing to bump or read does no work', async () => {
    await invalidate(handle, [])
    expect(await tagVersions(handle, [])).toEqual({})
  })

  test('a post change names the post, its address, the lists, and an old address', () => {
    const post = { id: 'P1', type: 'post', slug: 'new-slug' }
    expect(postTags(post)).toEqual(['post:P1', 'slug:post:new-slug', 'posts'])
    expect(postTags(post, 'old-slug')).toEqual([
      'post:P1',
      'slug:post:new-slug',
      'posts',
      'slug:post:old-slug',
    ])
    expect(postTags(post, 'new-slug')).toEqual(['post:P1', 'slug:post:new-slug', 'posts'])
  })
})
