import { describe, expect, test } from 'bun:test'
import { testKvNamespace } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { parseCacheEnv } from '../src/cache/config'
import { cacheKey, storeKeyFor } from '../src/cache/respond'
import {
  createKvStore,
  createMemoryStore,
  createRedisStore,
  type KvLike,
  type RedisLike,
} from '../src/cache/store'

describe('the memory store', () => {
  test('returns what was stored until it expires', async () => {
    let now = 1_000
    const store = createMemoryStore({ maxBytes: 10_000, now: () => now })
    await store.set('a', 'alpha', 60)
    expect(await store.get('a')).toBe('alpha')
    now += 59_999
    expect(await store.get('a')).toBe('alpha')
    now += 1
    expect(await store.get('a')).toBeNull()
    expect(store.size).toBe(0)
    expect(store.bytes).toBe(0)
  })

  test('evicts the least recently used entries when full', async () => {
    // Each entry is (1 + 98) characters, 2 bytes each: 198 bytes. Eight fit in 1,600, and each is
    // under the one-eighth share a single entry may take.
    const store = createMemoryStore({ maxBytes: 1600 })
    const value = 'x'.repeat(98)
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    for (const key of keys) await store.set(key, value, 60)
    expect(store.size).toBe(8)
    // Reading `a` makes `b` the least recently used.
    await store.get('a')
    await store.set('i', value, 60)
    expect(await store.get('b')).toBeNull()
    for (const key of ['a', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
      expect(await store.get(key)).toBe(value)
    }
    expect(store.bytes).toBeLessThanOrEqual(1600)
  })

  test('replacing an entry keeps the byte count exact', async () => {
    const store = createMemoryStore({ maxBytes: 10_000 })
    await store.set('k', 'short', 60)
    await store.set('k', 'a much longer value', 60)
    expect(store.size).toBe(1)
    expect(store.bytes).toBe(('k'.length + 'a much longer value'.length) * 2)
    await store.delete('k')
    expect(store.bytes).toBe(0)
  })

  test('refuses an entry too large to share the cache fairly', async () => {
    const store = createMemoryStore({ maxBytes: 8_000 })
    await store.set('small', 'y', 60)
    await store.set('huge', 'z'.repeat(600), 60)
    expect(await store.get('huge')).toBeNull()
    expect(await store.get('small')).toBe('y')
  })
})

describe('the Redis store', () => {
  test('sets an expiry in whole seconds, at least one', async () => {
    const calls: unknown[][] = []
    const data = new Map<string, string>()
    const client: RedisLike = {
      get: async (key) => data.get(key) ?? null,
      set: async (key, value, mode, seconds) => {
        calls.push([key, mode, seconds])
        data.set(key, value)
        return 'OK'
      },
      del: async (...keys) => {
        for (const key of keys) data.delete(key)
        return keys.length
      },
    }
    const store = createRedisStore(client)
    await store.set('a', 'alpha', 90.2)
    await store.set('b', 'beta', 0.1)
    expect(calls).toEqual([
      ['a', 'EX', 91],
      ['b', 'EX', 1],
    ])
    expect(await store.get('a')).toBe('alpha')
    await store.delete('a')
    expect(await store.get('a')).toBeNull()
  })
})

describe('the KV store', () => {
  test('round-trips through real KV, raising short expiries to its minimum', async () => {
    const namespace = (await testKvNamespace()) as unknown as KvLike
    const puts: number[] = []
    const store = createKvStore({
      get: (key) => namespace.get(key),
      put: (key, value, options) => {
        puts.push(options.expirationTtl)
        return namespace.put(key, value, options)
      },
      delete: (key) => namespace.delete(key),
    })
    const key = await storeKeyFor(cacheKey('test', newId()))
    await store.set(key, '{"ok":true}', 5)
    expect(puts).toEqual([60])
    expect(await store.get(key)).toBe('{"ok":true}')
    await store.delete(key)
    expect(await store.get(key)).toBeNull()
  })
})

describe('cache keys', () => {
  test('stay apart however the parts are spelled, and fit any store', async () => {
    expect(cacheKey('posts.list', 'a,b', 'c')).not.toBe(cacheKey('posts.list', 'a', 'b,c'))
    expect(cacheKey('x', undefined)).toBe(cacheKey('x', null))
    const long = await storeKeyFor(cacheKey('posts.slug', 'x'.repeat(5000)))
    // KV allows 512 bytes. A hash keeps every key the same short length.
    expect(long.length).toBeLessThan(100)
    expect(await storeKeyFor('same')).toBe(await storeKeyFor('same'))
  })
})

describe('parseCacheEnv', () => {
  test('defaults to whatever the platform prefers, with a day of retention', () => {
    expect(parseCacheEnv({})).toEqual({
      kind: 'unset',
      redisUrl: null,
      memoryBytes: 64 * 1024 * 1024,
      ttlSeconds: 86_400,
    })
  })

  test('reads every setting', () => {
    expect(
      parseCacheEnv({
        CACHE_STORE: 'redis',
        REDIS_URL: 'redis://:secret@cache.internal:6379/0',
        CACHE_MEMORY_MB: '8',
        CACHE_TTL_SECONDS: '600',
      }),
    ).toEqual({
      kind: 'redis',
      redisUrl: 'redis://:secret@cache.internal:6379/0',
      memoryBytes: 8 * 1024 * 1024,
      ttlSeconds: 600,
    })
  })

  test('names bad variables without printing the Redis password', () => {
    const errorFor = (env: Record<string, string>) => {
      try {
        parseCacheEnv(env)
      } catch (error) {
        return (error as Error).message
      }
      throw new Error('Expected parseCacheEnv to throw')
    }
    expect(errorFor({ CACHE_STORE: 'disk' })).toContain('CACHE_STORE')
    expect(errorFor({ CACHE_STORE: 'redis' })).toContain('REDIS_URL is required')
    const badUrl = errorFor({ REDIS_URL: 'http://user:hunter2@example.com' })
    expect(badUrl).toContain('REDIS_URL')
    expect(badUrl).not.toContain('hunter2')
    expect(errorFor({ CACHE_TTL_SECONDS: '10' })).toContain('CACHE_TTL_SECONDS')
    expect(errorFor({ CACHE_MEMORY_MB: '0' })).toContain('CACHE_MEMORY_MB')
  })
})
