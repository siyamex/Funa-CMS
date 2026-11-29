import { AwsClient } from 'aws4fetch'
import { assertSafeKey, type MediaStorage } from './storage'

export interface S3StorageOptions {
  /** Such as `https://s3.eu-west-1.amazonaws.com` or `https://<account>.r2.cloudflarestorage.com`. */
  endpoint: string
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  /**
   * `https://endpoint/bucket/key` when true, `https://bucket.endpoint/key` when false. Path style works
   * with AWS, R2, MinIO and Backblaze, so it's the default.
   */
  forcePathStyle?: boolean
  /** For tests. */
  fetch?: typeof fetch
}

export class S3Error extends Error {
  override name = 'S3Error'
}

/** Waits before each retry of a throttled or failed request. Short, because a person is waiting. */
const RETRY_DELAYS_MS = [100, 400]

const isRetryable = (status: number) => status === 429 || status >= 500

/**
 * Any S3-compatible service, signed with aws4fetch so the same code runs on Bun and on Workers. Each
 * key is its own request: deleting one upload means at most a handful of objects.
 */
export function createS3Storage(options: S3StorageOptions): MediaStorage {
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: 's3',
    region: options.region,
  })
  const endpoint = new URL(options.endpoint)
  const pathStyle = options.forcePathStyle ?? true
  const send = options.fetch ?? fetch

  const urlFor = (key: string) => {
    assertSafeKey(key)
    const path = key.split('/').map(encodeURIComponent).join('/')
    const base = endpoint.pathname.replace(/\/+$/, '')
    if (pathStyle) {
      return `${endpoint.origin}${base}/${encodeURIComponent(options.bucket)}/${path}`
    }
    return `${endpoint.protocol}//${options.bucket}.${endpoint.host}${base}/${path}`
  }

  /** Signed afresh for every attempt, because a signature records the time it was made. */
  const request = async (key: string, init: RequestInit): Promise<Response> => {
    const url = urlFor(key)
    for (let attempt = 0; ; attempt += 1) {
      const delay = RETRY_DELAYS_MS[attempt]
      try {
        const response = await send(await client.sign(url, init))
        if (delay === undefined || !isRetryable(response.status)) return response
        await response.body?.cancel()
      } catch (error) {
        // A network failure. Every request here is safe to repeat: PUT and DELETE are idempotent.
        if (delay === undefined) throw error
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  const fail = async (action: string, key: string, response: Response) => {
    // S3 error bodies are XML naming the problem. Kept short, and never includes credentials.
    const detail = (await response.text().catch(() => '')).slice(0, 300)
    return new S3Error(`S3 ${action} of "${key}" failed with ${response.status}: ${detail}`)
  }

  const etagOf = (response: Response) => response.headers.get('etag')

  const head = async (key: string) => {
    const response = await request(key, { method: 'HEAD' })
    if (response.status === 404) return null
    if (!response.ok) throw await fail('lookup', key, response)
    return { size: Number(response.headers.get('content-length') ?? 0), etag: etagOf(response) }
  }

  return {
    provider: 's3',
    head,

    async put(key, bytes, contentType) {
      const response = await request(key, {
        method: 'PUT',
        body: bytes,
        headers: { 'content-type': contentType, 'content-length': String(bytes.length) },
      })
      if (!response.ok) throw await fail('upload', key, response)
      await response.body?.cancel()
    },

    async get(key, range) {
      if (range && range.length === 0) {
        const found = await head(key)
        return found ? { ...found, body: new Blob([]).stream() } : null
      }
      const response = await request(key, {
        method: 'GET',
        headers: range ? { range: `bytes=${range.offset}-${range.offset + range.length - 1}` } : {},
      })
      if (response.status === 404) {
        await response.body?.cancel()
        return null
      }
      if (!response.ok || !response.body) throw await fail('download', key, response)
      // A service that ignores Range would send the whole file under a 206 header. Better to fail.
      if (range && response.status !== 206) {
        await response.body.cancel()
        throw new S3Error(`S3 download of "${key}" ignored the requested range`)
      }
      // A partial response reports the whole object's size after the slash in Content-Range.
      const total = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1]
      const size = Number(total ?? response.headers.get('content-length') ?? 0)
      return { size, etag: etagOf(response), body: response.body }
    },

    async delete(keys) {
      await Promise.all(
        keys.map(async (key) => {
          const response = await request(key, { method: 'DELETE' })
          // 404 means it's already gone, which is what was wanted.
          if (!response.ok && response.status !== 404) throw await fail('delete', key, response)
          await response.body?.cancel()
        }),
      )
    },
  }
}
