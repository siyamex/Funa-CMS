import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeDir, testR2Bucket } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { AwsV4Signer } from 'aws4fetch'
import type { Server } from 'bun'
import { type MediaStorage, UnsafeKeyError } from '../src/media/storage'
import { createLocalStorage } from '../src/media/storage-local'
import { createR2Storage, type R2BucketLike } from '../src/media/storage-r2'
import { createS3Storage, S3Error } from '../src/media/storage-s3'

const CREDENTIALS = { accessKeyId: 'AKIDTEST', secretAccessKey: 'test-secret-key' }
const BUCKET = 'test-bucket'

const text = (value: string) => new TextEncoder().encode(value)
const read = (stream: ReadableStream) => new Response(stream).text()

interface StoredS3Object {
  bytes: Uint8Array<ArrayBuffer>
  contentType: string | null
}

/**
 * Enough of S3 to exercise the driver: objects, ranges and deletes, with every request's signature
 * recomputed from what arrived. A signature over the wrong path, headers or time fails here as it
 * would against AWS.
 */
function startFakeS3() {
  const objects = new Map<string, StoredS3Object>()
  const state = { failNext: 0, failStatus: 503, requests: 0, badSignatures: 0 }

  async function signatureValid(request: Request): Promise<boolean> {
    const authorization = request.headers.get('authorization') ?? ''
    const signedHeaders = /SignedHeaders=([^,]+)/.exec(authorization)?.[1]?.split(';') ?? []
    const headers = new Headers()
    for (const name of signedHeaders) headers.set(name, request.headers.get(name) ?? '')
    const signer = new AwsV4Signer({
      method: request.method,
      url: request.url,
      headers,
      ...CREDENTIALS,
      service: 's3',
      region: 'auto',
      datetime: request.headers.get('x-amz-date') ?? '',
    })
    return (await signer.authHeader()) === authorization
  }

  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      state.requests += 1
      if (state.failNext > 0) {
        state.failNext -= 1
        return new Response('<Error><Code>SlowDown</Code></Error>', { status: state.failStatus })
      }
      if (!(await signatureValid(request))) {
        state.badSignatures += 1
        return new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 })
      }
      const path = decodeURIComponent(new URL(request.url).pathname)
      const prefix = `/${BUCKET}/`
      if (!path.startsWith(prefix))
        return new Response('<Error>NoSuchBucket</Error>', { status: 404 })
      const key = path.slice(prefix.length)
      const object = objects.get(key)
      const etag = object ? `"${Bun.hash(object.bytes).toString(16)}"` : ''

      switch (request.method) {
        case 'PUT': {
          const bytes = new Uint8Array(await request.arrayBuffer())
          if (Number(request.headers.get('content-length')) !== bytes.length) {
            return new Response('<Error>IncompleteBody</Error>', { status: 400 })
          }
          objects.set(key, { bytes, contentType: request.headers.get('content-type') })
          return new Response(null, { status: 200 })
        }
        case 'HEAD':
          if (!object) return new Response(null, { status: 404 })
          return new Response(null, {
            headers: { 'content-length': String(object.bytes.length), etag },
          })
        case 'GET': {
          if (!object) return new Response('<Error>NoSuchKey</Error>', { status: 404 })
          const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? '')
          if (range) {
            const start = Number(range[1])
            const end = Number(range[2])
            return new Response(object.bytes.slice(start, end + 1), {
              status: 206,
              headers: {
                etag,
                'content-range': `bytes ${start}-${end}/${object.bytes.length}`,
              },
            })
          }
          return new Response(object.bytes, { headers: { etag } })
        }
        case 'DELETE':
          objects.delete(key)
          return new Response(null, { status: 204 })
        default:
          return new Response(null, { status: 405 })
      }
    },
  })
  return { server, objects, state, endpoint: `http://127.0.0.1:${server.port}` }
}

const fakeS3 = startFakeS3()
let localDir = ''

/**
 * Miniflare's bucket, reached from Bun through its proxy. The proxy can't carry an object's body
 * stream across, so bodies are read in workerd and handed over as bytes. Everything else, ranges
 * included, is real R2 behavior. The platform test streams bodies inside workerd itself.
 */
async function proxiedR2Bucket(): Promise<R2BucketLike> {
  const bucket = (await testR2Bucket()) as unknown as {
    get(
      key: string,
      options?: unknown,
    ): Promise<{ size: number; httpEtag: string; arrayBuffer(): Promise<ArrayBuffer> } | null>
  } & R2BucketLike
  return {
    put: (key, value, options) => bucket.put(key, value, options),
    head: (key) => bucket.head(key),
    delete: (keys) => bucket.delete(keys),
    async get(key, options) {
      const object = await bucket.get(key, options)
      if (!object) return null
      const bytes = new Uint8Array(await object.arrayBuffer())
      return {
        size: object.size,
        httpEtag: object.httpEtag,
        body: new Response(bytes).body as ReadableStream,
      }
    },
  }
}

const drivers: [string, () => Promise<MediaStorage>][] = [
  ['local', async () => createLocalStorage(localDir)],
  ['r2', async () => createR2Storage(await proxiedR2Bucket())],
  [
    's3',
    async () =>
      createS3Storage({
        endpoint: fakeS3.endpoint,
        bucket: BUCKET,
        region: 'auto',
        ...CREDENTIALS,
      }),
  ],
]

beforeAll(() => {
  // A space in the path, as in this repo's own location and many Windows home folders.
  localDir = mkdtempSync(join(tmpdir(), 'of media '))
})

afterAll(async () => {
  await fakeS3.server.stop(true)
  await removeDir(localDir)
})

/** A fresh, valid key, so tests sharing a bucket never collide. */
const keyFor = (name = 'photo', extension = 'jpg') => `2026/11/${newId()}/${name}.${extension}`

describe.each(drivers)('%s storage', (_name, make) => {
  let storage: MediaStorage
  beforeAll(async () => {
    storage = await make()
  })

  test('stores and returns an object, with its size and an ETag', async () => {
    const key = keyFor()
    await storage.put(key, text('hello media'), 'image/jpeg')
    const object = await storage.get(key)
    expect(object?.size).toBe(11)
    expect(object?.etag).toBeTruthy()
    expect(await read(object?.body as ReadableStream)).toBe('hello media')
    expect(await storage.head(key)).toEqual({ size: 11, etag: object?.etag ?? null })
  })

  test('reads a byte range, reporting the whole size', async () => {
    const key = keyFor()
    await storage.put(key, text('0123456789'), 'image/jpeg')
    const middle = await storage.get(key, { offset: 3, length: 4 })
    expect(middle?.size).toBe(10)
    expect(await read(middle?.body as ReadableStream)).toBe('3456')
    const last = await storage.get(key, { offset: 9, length: 1 })
    expect(await read(last?.body as ReadableStream)).toBe('9')
    const none = await storage.get(key, { offset: 0, length: 0 })
    expect(await read(none?.body as ReadableStream)).toBe('')
  })

  test('replaces an object stored under the same key', async () => {
    const key = keyFor()
    await storage.put(key, text('first'), 'image/jpeg')
    await storage.put(key, text('second version'), 'image/jpeg')
    const object = await storage.get(key)
    expect(await read(object?.body as ReadableStream)).toBe('second version')
  })

  test('reports a missing object as null', async () => {
    const key = keyFor()
    expect(await storage.get(key)).toBeNull()
    expect(await storage.get(key, { offset: 0, length: 1 })).toBeNull()
    expect(await storage.head(key)).toBeNull()
  })

  test('deletes several objects, and deleting again is not an error', async () => {
    const original = keyFor()
    const copy = original.replace('.jpg', '-640w.webp')
    await storage.put(original, text('a'), 'image/jpeg')
    await storage.put(copy, text('b'), 'image/webp')
    await storage.delete([original, copy])
    expect(await storage.head(original)).toBeNull()
    expect(await storage.head(copy)).toBeNull()
    await storage.delete([original, copy])
    await storage.delete([])
  })

  test('stores names in any script', async () => {
    const key = keyFor('عکس-تابستان', 'png')
    await storage.put(key, text('rtl'), 'image/png')
    expect(await read((await storage.get(key))?.body as ReadableStream)).toBe('rtl')
    await storage.delete([key])
  })

  test('refuses keys the server would never generate', async () => {
    const id = newId()
    for (const key of [
      `2026/11/${id}/../../../escape.jpg`,
      `../${id}.jpg`,
      `2026/11/${id}/a.html`,
    ]) {
      await expect(storage.put(key, text('x'), 'text/html')).rejects.toBeInstanceOf(UnsafeKeyError)
      await expect(storage.get(key)).rejects.toBeInstanceOf(UnsafeKeyError)
      await expect(storage.delete([key])).rejects.toBeInstanceOf(UnsafeKeyError)
    }
  })
})

describe('local storage specifics', () => {
  test('writes into place atomically and tidies the upload folder on delete', async () => {
    const storage = createLocalStorage(localDir)
    const key = keyFor()
    await storage.put(key, text('x'), 'image/jpeg')
    const folder = join(localDir, ...key.split('/').slice(0, 3))
    expect(readdirSync(folder)).toEqual(['photo.jpg'])
    await storage.delete([key])
    expect(existsSync(folder)).toBe(false)
  })
})

describe('S3 storage specifics', () => {
  const s3 = (overrides: Partial<Parameters<typeof createS3Storage>[0]> = {}) =>
    createS3Storage({
      endpoint: fakeS3.endpoint,
      bucket: BUCKET,
      region: 'auto',
      ...CREDENTIALS,
      ...overrides,
    })

  test('sends the content type and a valid signature', async () => {
    const key = keyFor()
    const before = fakeS3.state.badSignatures
    await s3().put(key, text('typed'), 'image/avif')
    expect(fakeS3.objects.get(key)?.contentType).toBe('image/avif')
    expect(fakeS3.state.badSignatures).toBe(before)
  })

  test('wrong credentials fail loudly instead of looking like a missing file', async () => {
    const storage = s3({ secretAccessKey: 'wrong' })
    const key = keyFor()
    await expect(storage.put(key, text('x'), 'image/jpeg')).rejects.toBeInstanceOf(S3Error)
    await expect(storage.head(key)).rejects.toBeInstanceOf(S3Error)
    await expect(storage.get(key)).rejects.toBeInstanceOf(S3Error)
  })

  test('retries throttling and brief outages, then gives up', async () => {
    const storage = s3()
    const key = keyFor()
    fakeS3.state.failNext = 2
    await storage.put(key, text('after retries'), 'image/jpeg')
    expect(await read((await storage.get(key))?.body as ReadableStream)).toBe('after retries')

    fakeS3.state.failNext = 3
    const start = fakeS3.state.requests
    await expect(storage.put(keyFor(), text('x'), 'image/jpeg')).rejects.toBeInstanceOf(S3Error)
    expect(fakeS3.state.requests - start).toBe(3)
    fakeS3.state.failNext = 0
  })

  test('does not retry a refusal', async () => {
    const start = fakeS3.state.requests
    await expect(s3({ secretAccessKey: 'wrong' }).head(keyFor())).rejects.toBeInstanceOf(S3Error)
    expect(fakeS3.state.requests - start).toBe(1)
  })

  test('builds virtual-hosted URLs when path style is off', async () => {
    const seen: string[] = []
    const storage = createS3Storage({
      endpoint: 'https://s3.eu-west-1.amazonaws.com',
      bucket: 'my-bucket',
      region: 'eu-west-1',
      ...CREDENTIALS,
      forcePathStyle: false,
      fetch: (async (input: Request) => {
        seen.push(input.url)
        return new Response(null, { status: 404 })
      }) as typeof fetch,
    })
    const key = keyFor('عکس', 'png')
    await storage.head(key)
    expect(seen).toEqual([
      `https://my-bucket.s3.eu-west-1.amazonaws.com/${key.split('/').map(encodeURIComponent).join('/')}`,
    ])
  })

  test('refuses a service that ignores the requested range', async () => {
    const storage = createS3Storage({
      endpoint: 'https://s3.example.com',
      bucket: BUCKET,
      region: 'auto',
      ...CREDENTIALS,
      fetch: (async () =>
        new Response('the whole file', { status: 200 })) as unknown as typeof fetch,
    })
    await expect(storage.get(keyFor(), { offset: 2, length: 3 })).rejects.toBeInstanceOf(S3Error)
  })
})
