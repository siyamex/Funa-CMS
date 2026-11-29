/**
 * Where cached responses are kept. Stores only hold data: whether an entry is still fresh is decided
 * by the tag versions in the database, so a store may be slow to forget, or forget early, without ever
 * serving stale content.
 */
export interface CacheStore {
  readonly kind: 'memory' | 'redis' | 'kv'
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds: number): Promise<void>
  delete(key: string): Promise<void>
}

export interface MemoryStoreOptions {
  maxBytes: number
  now?: () => number
}

/** Entries larger than this share of the whole cache aren't kept, so one can't push out all others. */
const MAX_ENTRY_SHARE = 8

/**
 * A bounded, least-recently-used cache in this process. Right for a single Bun server, and for Worker
 * isolates, which each get their own. Sizes are counted in UTF-16 code units, about 2 bytes each.
 */
export function createMemoryStore({ maxBytes, now = Date.now }: MemoryStoreOptions): CacheStore & {
  readonly size: number
  readonly bytes: number
} {
  const entries = new Map<string, { value: string; expiresAt: number; bytes: number }>()
  let bytes = 0

  const remove = (key: string) => {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    bytes -= entry.bytes
  }

  return {
    kind: 'memory',
    get size() {
      return entries.size
    },
    get bytes() {
      return bytes
    },

    async get(key) {
      const entry = entries.get(key)
      if (!entry) return null
      if (entry.expiresAt <= now()) {
        remove(key)
        return null
      }
      // Map keeps insertion order, so moving a used entry to the end makes the first the least recent.
      entries.delete(key)
      entries.set(key, entry)
      return entry.value
    },

    async set(key, value, ttlSeconds) {
      remove(key)
      const size = (key.length + value.length) * 2
      if (size > maxBytes / MAX_ENTRY_SHARE) return
      entries.set(key, { value, expiresAt: now() + ttlSeconds * 1000, bytes: size })
      bytes += size
      for (const oldest of entries.keys()) {
        if (bytes <= maxBytes) break
        remove(oldest)
      }
    },

    async delete(key) {
      remove(key)
    },
  }
}

/** The parts of Bun's `RedisClient` this store uses. */
export interface RedisLike {
  get(key: string): Promise<string | null>
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>
  del(...keys: string[]): Promise<number>
}

/** Redis, shared by every replica of a Bun server. */
export function createRedisStore(client: RedisLike): CacheStore {
  return {
    kind: 'redis',
    get: (key) => client.get(key),
    async set(key, value, ttlSeconds) {
      await client.set(key, value, 'EX', Math.max(1, Math.ceil(ttlSeconds)))
    },
    async delete(key) {
      await client.del(key)
    },
  }
}

/** The parts of Cloudflare's `KVNamespace` this store uses. */
export interface KvLike {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>
  delete(key: string): Promise<void>
}

/** KV refuses expiry times shorter than this. */
const KV_MIN_TTL_SECONDS = 60

/**
 * Workers KV, shared by every isolate and location. Each miss is a write, which KV bills for, and the
 * free plan allows 1,000 writes a day. Without a KV binding, Workers use per-isolate memory instead.
 */
export function createKvStore(namespace: KvLike): CacheStore {
  return {
    kind: 'kv',
    get: (key) => namespace.get(key),
    set: (key, value, ttlSeconds) =>
      namespace.put(key, value, {
        expirationTtl: Math.max(KV_MIN_TTL_SECONDS, Math.ceil(ttlSeconds)),
      }),
    delete: (key) => namespace.delete(key),
  }
}
