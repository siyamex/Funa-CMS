import type { UploadMimeType } from '@funa-cms/shared'

/**
 * Identifies uploads from their first bytes. Names and browser-supplied types are trivially forged, and
 * a file served under the wrong type is how uploads turn into stored cross-site scripting.
 *
 * Every reader here treats its input as hostile: each offset is bounds-checked before it's read.
 */

const ascii = (bytes: Uint8Array, offset: number, length: number): string => {
  if (offset < 0 || offset + length > bytes.length) return ''
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte)

const uint32BE = (bytes: Uint8Array, offset: number): number | null =>
  offset + 4 <= bytes.length
    ? (bytes[offset] ?? 0) * 2 ** 24 +
      ((bytes[offset + 1] ?? 0) << 16) +
      ((bytes[offset + 2] ?? 0) << 8) +
      (bytes[offset + 3] ?? 0)
    : null

const AVIF_BRANDS = new Set(['avif', 'avis'])
const MP4_VIDEO_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'dash',
  'M4V ',
  'M4VP',
  'mmp4',
])
const MP4_AUDIO_BRANDS = new Set(['M4A ', 'M4B '])

/** Reads an ISO-BMFF `ftyp` box: the container behind AVIF, MP4 and M4A. */
function ftypBrands(bytes: Uint8Array): { major: string; compatible: Set<string> } | null {
  if (ascii(bytes, 4, 4) !== 'ftyp') return null
  const size = uint32BE(bytes, 0)
  if (size === null || size < 16) return null
  const end = Math.min(size, bytes.length)
  const compatible = new Set<string>()
  for (let offset = 16; offset + 4 <= end; offset += 4) compatible.add(ascii(bytes, offset, 4))
  return { major: ascii(bytes, 8, 4), compatible }
}

function sniffFtyp(bytes: Uint8Array): UploadMimeType | null {
  const brands = ftypBrands(bytes)
  if (!brands) return null
  const { major, compatible } = brands
  // HEIC shares the container with AVIF but most browsers can't display it, so it's refused.
  if (AVIF_BRANDS.has(major)) return 'image/avif'
  if (
    (major === 'mif1' || major === 'msf1') &&
    (compatible.has('avif') || compatible.has('avis'))
  ) {
    return 'image/avif'
  }
  if (MP4_AUDIO_BRANDS.has(major)) return 'audio/mp4'
  if (MP4_VIDEO_BRANDS.has(major)) return 'video/mp4'
  return null
}

/** EBML files are WebM or Matroska. Only WebM plays in browsers, and its DocType says which it is. */
function isWebm(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return false
  const header = ascii(bytes, 0, Math.min(bytes.length, 64))
  return header.includes('webm')
}

/** An MPEG audio frame header: 11 sync bits, then a valid version and a layer other than reserved. */
function isMp3Frame(bytes: Uint8Array): boolean {
  const first = bytes[0]
  const second = bytes[1]
  if (first !== 0xff || second === undefined) return false
  const synced = (second & 0xe0) === 0xe0
  const version = (second >> 3) & 0b11
  const layer = (second >> 1) & 0b11
  // Version 01 is reserved. Layer 00 is reserved, and it's also what AAC's ADTS header uses.
  return synced && version !== 0b01 && layer !== 0b00
}

export function sniffUpload(bytes: Uint8Array): UploadMimeType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  const six = ascii(bytes, 0, 6)
  if (six === 'GIF87a' || six === 'GIF89a') return 'image/gif'
  if (ascii(bytes, 0, 4) === 'RIFF') {
    const form = ascii(bytes, 8, 4)
    if (form === 'WEBP') return 'image/webp'
    if (form === 'WAVE') return 'audio/wav'
    return null
  }
  if (ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf'
  // Fonts: WOFF2 and WOFF wrappers, OpenType with CFF outlines, and TrueType's version number.
  const four = ascii(bytes, 0, 4)
  if (four === 'wOF2') return 'font/woff2'
  if (four === 'wOFF') return 'font/woff'
  if (four === 'OTTO') return 'font/otf'
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00]) || four === 'true') return 'font/ttf'
  if (ascii(bytes, 0, 4) === 'OggS') return 'audio/ogg'
  if (isWebm(bytes)) return 'video/webm'
  if (ascii(bytes, 0, 3) === 'ID3' || isMp3Frame(bytes)) return 'audio/mpeg'
  return sniffFtyp(bytes)
}

/** Far enough for any real EXIF block, which must sit near the start of the file. */
const MAX_JPEG_HEADER_SCAN = 256 * 1024

/**
 * The EXIF orientation of a JPEG (1 to 8), or null when there's none. Phones store photos sideways and
 * set this flag, so 5 to 8 mean the displayed width and height are the stored ones swapped.
 */
export function jpegOrientation(bytes: Uint8Array): number | null {
  if (!startsWith(bytes, [0xff, 0xd8])) return null
  const limit = Math.min(bytes.length, MAX_JPEG_HEADER_SCAN)
  let offset = 2
  while (offset + 4 <= limit) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1] ?? 0
    // Start of scan or end of image: the metadata segments are over.
    if (marker === 0xda || marker === 0xd9) return null
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)
    if (length < 2) return null
    const start = offset + 4
    if (marker === 0xe1 && ascii(bytes, start, 6) === 'Exif\0\0') {
      const end = Math.min(offset + 2 + length, bytes.length)
      return tiffOrientation(bytes.subarray(start + 6, end))
    }
    offset += 2 + length
  }
  return null
}

function tiffOrientation(tiff: Uint8Array): number | null {
  const order = ascii(tiff, 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const little = order === 'II'
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const u16 = (at: number) => (at + 2 <= tiff.length ? view.getUint16(at, little) : null)
  const u32 = (at: number) => (at + 4 <= tiff.length ? view.getUint32(at, little) : null)
  if (u16(2) !== 42) return null
  const ifd = u32(4)
  if (ifd === null) return null
  const entries = u16(ifd)
  if (entries === null) return null
  for (let index = 0; index < entries; index += 1) {
    const entry = ifd + 2 + index * 12
    const tag = u16(entry)
    if (tag === null) return null
    if (tag === 0x0112) {
      const value = u16(entry + 8)
      return value !== null && value >= 1 && value <= 8 ? value : null
    }
  }
  return null
}

/** True for EXIF orientations that turn the image a quarter turn, swapping width and height. */
export const swapsDimensions = (orientation: number | null) =>
  orientation !== null && orientation >= 5

function isAnimatedPng(bytes: Uint8Array): boolean {
  // APNG declares itself with an `acTL` chunk, which must come before the first `IDAT`.
  let offset = 8
  while (offset + 8 <= bytes.length) {
    const length = uint32BE(bytes, offset)
    const type = ascii(bytes, offset + 4, 4)
    if (length === null) return false
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    offset += 12 + length
  }
  return false
}

function isAnimatedWebp(bytes: Uint8Array): boolean {
  // Animation is a flag in the extended (`VP8X`) header, which is always the first chunk.
  return ascii(bytes, 12, 4) === 'VP8X' && ((bytes[20] ?? 0) & 0x02) !== 0
}

/** Animated images would lose their animation when resized, so they're served as uploaded. */
export function isAnimated(bytes: Uint8Array, mimeType: UploadMimeType): boolean {
  switch (mimeType) {
    case 'image/gif':
      // Nearly every GIF that isn't tiny is animated, and walking its blocks to be sure isn't worth it.
      return true
    case 'image/png':
      return isAnimatedPng(bytes)
    case 'image/webp':
      return isAnimatedWebp(bytes)
    case 'image/avif':
      return ftypBrands(bytes)?.major === 'avis'
    default:
      return false
  }
}
