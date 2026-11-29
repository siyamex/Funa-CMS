/**
 * Fetching an old site's files for an import. An export is a file anyone could have written, so its
 * addresses are treated with care: only http and https, nothing on a private network unless it's the
 * exported site itself (someone moving from the old site on their own machine), every redirect checked
 * the same way, and no more bytes read than an upload may have.
 */

export interface FetchedFile {
  bytes: Uint8Array<ArrayBuffer>
  /** The file's name, from the last part of its address. */
  filename: string
}

/** Fetches one file. Throws `MediaFetchError`, saying why, when it can't. */
export type MediaFetcher = (url: string) => Promise<FetchedFile>

export class MediaFetchError extends Error {
  override name = 'MediaFetchError'
}

export interface DownloaderOptions {
  maxBytes: number
  /** The exported site's hosts, such as `example.com:8080`, which may be on a private network. */
  ownHosts: readonly string[]
  fetch?: (input: URL, init: RequestInit) => Promise<Response>
  /**
   * Resolves a host name to its addresses, so a name pointing at a private address is refused too. Left
   * out where the platform can't, such as on Workers, whose requests can't reach private networks.
   */
  lookup?: (hostname: string) => Promise<readonly string[]>
  timeoutMs?: number
}

const MAX_REDIRECTS = 5
const DEFAULT_TIMEOUT_MS = 60_000
const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** The last part of an address's path, decoded, such as `harbour.jpg`. */
export function filenameFromUrl(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? ''
    try {
      return decodeURIComponent(last) || 'file'
    } catch {
      return last || 'file'
    }
  } catch {
    return 'file'
  }
}

function ipv4Private(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false
  }
  const [a = 0, b = 0] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

function ipv6Private(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (value === '::' || value === '::1') return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value)?.[1]
  if (mapped) return ipv4Private(mapped)
  // URLs write an IPv4 address inside IPv6 in hex: `[::ffff:10.0.0.1]` becomes `[::ffff:a00:1]`.
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value)
  if (hex) {
    const high = Number.parseInt(hex[1] ?? '0', 16)
    const low = Number.parseInt(hex[2] ?? '0', 16)
    return ipv4Private(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }
  return /^(?:f[cd]|fe[89ab])[0-9a-f]{0,2}:/.test(value)
}

/** Loopback, private, link-local and similar addresses, and names that only mean something locally. */
export function isPrivateAddress(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.includes(':') || host.startsWith('[')) return ipv6Private(host)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return ipv4Private(host)
  return (
    host === '' ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.')
  )
}

async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    throw new MediaFetchError(tooLarge(maxBytes))
  }
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel()
      throw new MediaFetchError(tooLarge(maxBytes))
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

const tooLarge = (maxBytes: number) =>
  `It’s larger than the ${Math.round(maxBytes / (1024 * 1024))} MB uploads may be here (MEDIA_MAX_UPLOAD_MB).`

export function createMediaDownloader(options: DownloaderOptions): MediaFetcher {
  const {
    maxBytes,
    fetch: fetchImpl = (input, init) => fetch(input, init),
    lookup,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options
  const ownHosts = new Set(options.ownHosts.map((host) => host.toLowerCase()))

  const check = async (url: URL) => {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new MediaFetchError(`Only http and https addresses are fetched, not ${url.protocol}.`)
    }
    if (url.username || url.password) {
      throw new MediaFetchError('Addresses with a user name or password in them aren’t fetched.')
    }
    if (ownHosts.has(url.host.toLowerCase())) return
    const refuse = () =>
      new MediaFetchError(
        'It’s on a private network, and only the exported site itself may be fetched from there.',
      )
    if (isPrivateAddress(url.hostname)) throw refuse()
    if (lookup) {
      let addresses: readonly string[]
      try {
        addresses = await lookup(url.hostname)
      } catch {
        throw new MediaFetchError(`No address could be found for ${url.hostname}.`)
      }
      if (addresses.some(isPrivateAddress)) throw refuse()
    }
  }

  return async (address) => {
    let url: URL
    try {
      url = new URL(address)
    } catch {
      throw new MediaFetchError('Its address isn’t a valid URL.')
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await check(url)
      let response: Response
      try {
        response = await fetchImpl(url, {
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { accept: '*/*', 'user-agent': 'FunaCMS-Import/1' },
        })
      } catch (error) {
        const name = (error as Error | undefined)?.name
        throw new MediaFetchError(
          name === 'TimeoutError' || name === 'AbortError'
            ? `It took longer than ${Math.round(timeoutMs / 1000)} seconds to download.`
            : `The old site couldn’t be reached: ${(error as Error | undefined)?.message ?? 'unknown error'}.`,
        )
      }
      if (REDIRECTS.has(response.status)) {
        await response.body?.cancel()
        const location = response.headers.get('location')
        if (!location) throw new MediaFetchError('The old site redirected it nowhere.')
        url = new URL(location, url)
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new MediaFetchError(`The old site answered ${response.status} for it.`)
      }
      return { bytes: await readLimited(response, maxBytes), filename: filenameFromUrl(url.href) }
    }
    throw new MediaFetchError('The old site redirected it too many times.')
  }
}
