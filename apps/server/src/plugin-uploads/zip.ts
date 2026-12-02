/**
 * Reads a `.zip` into its files, for plugin packages. Only what a package needs: files stored as they
 * are or deflated, with sizes and checksums that match. Anything else is refused with a reason a person
 * can act on: encrypted entries, Zip64, links, paths that climb out of the package, or more files or
 * bytes than the limits allow. Uses the platform's own `DecompressionStream`, so it runs on Bun and on
 * Workers alike.
 */

export class ZipError extends Error {
  override name = 'ZipError'
}

export interface ZipLimits {
  files: number
  unpackedBytes: number
  pathLength: number
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** A path inside the package, made plain, or null when it could escape it or name nothing. */
export function safePath(name: string, limit: number): string | null {
  if (name.length === 0 || name.length > limit) return null
  if (
    name.includes('\\') ||
    name.includes('\0') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/.test(name)
  ) {
    return null
  }
  const parts = name.split('/')
  if (parts.some((part) => part === '..' || part === '.')) return null
  if (!/^[A-Za-z0-9_./ -]+$/.test(name)) return null
  return name
}

async function inflate(bytes: Uint8Array, expected: number): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice()])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const out = new Uint8Array(expected)
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    // More than it said it would be: a zip bomb, or a damaged file. Stop at once.
    if (length + value.length > expected) {
      await reader.cancel()
      throw new ZipError('A file in the zip is larger than the zip says it is.')
    }
    out.set(value, length)
    length += value.length
  }
  if (length !== expected)
    throw new ZipError('A file in the zip is shorter than the zip says it is.')
  return out
}

export async function readZip(
  bytes: Uint8Array,
  limits: ZipLimits,
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The end record is in the last 22 bytes, plus a comment of up to 65,535.
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === EOCD) {
      end = at
      break
    }
  }
  if (end < 0) throw new ZipError('This isn’t a zip file.')
  const count = view.getUint16(end + 10, true)
  const centralSize = view.getUint32(end + 12, true)
  const centralStart = view.getUint32(end + 16, true)
  if (count === 0xffff || centralStart === 0xffffffff) {
    throw new ZipError('The zip uses Zip64, which isn’t supported. Make an ordinary zip.')
  }
  if (count > limits.files) throw new ZipError(`The zip has more than ${limits.files} files.`)
  if (centralStart + centralSize > end) throw new ZipError('The zip is damaged.')

  const files = new Map<string, Uint8Array>()
  let unpacked = 0
  let at = centralStart
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) {
      throw new ZipError('The zip is damaged.')
    }
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const crc = view.getUint32(at + 16, true)
    const packedSize = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const madeBy = view.getUint16(at + 4, true) >> 8
    const external = view.getUint32(at + 38, true)
    const localAt = view.getUint32(at + 42, true)
    const rawName = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength

    if (rawName.endsWith('/')) continue
    if (flags & 1) throw new ZipError('The zip is encrypted. Make it without a password.')
    if (packedSize === 0xffffffff || size === 0xffffffff) {
      throw new ZipError('The zip uses Zip64, which isn’t supported. Make an ordinary zip.')
    }
    // Unix links: made on Unix, with the link file type in the high bits.
    if (madeBy === 3 && ((external >>> 16) & 0o170000) === 0o120000) {
      throw new ZipError(`“${rawName}” is a link. Put the file itself in the zip.`)
    }
    const name = safePath(rawName, limits.pathLength)
    if (!name) throw new ZipError(`“${rawName.slice(0, 80)}” isn’t a path a package may have.`)
    if (files.has(name)) throw new ZipError(`“${name}” is in the zip twice.`)
    unpacked += size
    if (unpacked > limits.unpackedBytes) {
      throw new ZipError(
        `Unpacked, the zip would be more than ${Math.round(limits.unpackedBytes / 1024 / 1024)} MB.`,
      )
    }

    if (localAt + 30 > bytes.length || view.getUint32(localAt, true) !== LOCAL) {
      throw new ZipError('The zip is damaged.')
    }
    const dataAt =
      localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true)
    if (dataAt + packedSize > bytes.length) throw new ZipError('The zip is damaged.')
    const packed = bytes.subarray(dataAt, dataAt + packedSize)
    let content: Uint8Array
    if (method === 0) {
      if (packedSize !== size) throw new ZipError('The zip is damaged.')
      content = packed.slice()
    } else if (method === 8) {
      content = await inflate(packed, size)
    } else {
      throw new ZipError(
        `“${name}” is compressed in a way that isn’t supported. Use ordinary zip compression.`,
      )
    }
    if (crc32(content) !== crc) throw new ZipError(`“${name}” is damaged in the zip.`)
    files.set(name, content)
  }
  return files
}

/**
 * The package's files as if the manifest were at the top: a zip of a folder holds everything in that one
 * folder, which is taken off.
 */
export function unwrapFolder(
  files: Map<string, Uint8Array>,
  manifest: string,
): Map<string, Uint8Array> {
  if (files.has(manifest)) return files
  const tops = new Set([...files.keys()].map((name) => name.split('/')[0]))
  if (tops.size !== 1) return files
  const [top] = [...tops]
  if (!files.has(`${top}/${manifest}`)) return files
  return new Map([...files].map(([name, content]) => [name.slice(`${top}/`.length), content]))
}
