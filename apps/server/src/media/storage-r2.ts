import { assertSafeKey, type MediaStorage } from './storage'

/** The parts of Cloudflare's `R2Bucket` this driver uses, so tests can pass Miniflare's. */
export interface R2BucketLike {
  put(
    key: string,
    value: Uint8Array<ArrayBuffer>,
    options: { httpMetadata: { contentType: string } },
  ): Promise<unknown>
  head(key: string): Promise<{ size: number; httpEtag: string } | null>
  get(
    key: string,
    options?: { range: { offset: number; length: number } },
  ): Promise<{ size: number; httpEtag: string; body: ReadableStream } | null>
  delete(keys: string[]): Promise<void>
}

/** R2 deletes at most this many keys per call. */
const R2_DELETE_BATCH = 1000

/** A Cloudflare R2 bucket reached through a Worker binding: no credentials, and no egress fees. */
export function createR2Storage(bucket: R2BucketLike): MediaStorage {
  return {
    provider: 'r2',

    async put(key, bytes, contentType) {
      assertSafeKey(key)
      await bucket.put(key, bytes, { httpMetadata: { contentType } })
    },

    async head(key) {
      assertSafeKey(key)
      const object = await bucket.head(key)
      return object ? { size: object.size, etag: object.httpEtag } : null
    },

    async get(key, range) {
      assertSafeKey(key)
      if (range && range.length === 0) {
        const object = await bucket.head(key)
        if (!object) return null
        return { size: object.size, etag: object.httpEtag, body: new Blob([]).stream() }
      }
      const object = await bucket.get(key, range ? { range } : undefined)
      if (!object) return null
      return {
        size: object.size,
        etag: object.httpEtag,
        body: object.body as ReadableStream<Uint8Array>,
      }
    },

    async delete(keys) {
      for (const key of keys) assertSafeKey(key)
      for (let start = 0; start < keys.length; start += R2_DELETE_BATCH) {
        await bucket.delete(keys.slice(start, start + R2_DELETE_BATCH))
      }
    },
  }
}
