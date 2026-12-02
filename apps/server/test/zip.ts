import { crc32 } from '../src/plugin-uploads/zip'

/** A file for a test zip, with ways to make it wrong on purpose. */
export interface ZipEntry {
  name: string
  data: string | Uint8Array
  deflate?: boolean
  /** Written in place of the real checksum. */
  crc?: number
  /** Written in place of the real unpacked size. */
  size?: number
  flags?: number
  /** A Unix link, as zip tools record one. */
  link?: boolean
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice()])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Builds a zip in memory, one local header and one central record for each file. */
export async function makeZip(entries: readonly ZipEntry[]): Promise<Uint8Array<ArrayBuffer>> {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name)
    const data = typeof entry.data === 'string' ? new TextEncoder().encode(entry.data) : entry.data
    const packed = entry.deflate ? await deflateRaw(data) : data
    const crc = entry.crc ?? crc32(data)
    const size = entry.size ?? data.length
    const method = entry.deflate ? 8 : 0
    const local = new Uint8Array(30 + name.length + packed.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, entry.flags ?? 0, true)
    lv.setUint16(8, method, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, packed.length, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    local.set(name, 30)
    local.set(packed, 30 + name.length)
    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, entry.link ? (3 << 8) | 20 : 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, entry.flags ?? 0, true)
    cv.setUint16(10, method, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, packed.length, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(38, entry.link ? (0o120777 << 16) >>> 0 : 0, true)
    cv.setUint32(42, offset, true)
    central.set(name, 46)
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((sum, each) => sum + each.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + centralSize + 22)
  let at = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** A plugin package as a zip, from its manifest and its server code. */
export function pluginZip(
  manifest: Record<string, unknown> | string,
  code: string,
  extra: readonly ZipEntry[] = [],
  folder = '',
): Promise<Uint8Array<ArrayBuffer>> {
  return makeZip([
    {
      name: `${folder}funa-plugin.json`,
      data: typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
    },
    { name: `${folder}server.js`, data: code, deflate: true },
    ...extra,
  ])
}
