import { jpegOrientation } from './sniff'
import type { Bytes } from './storage'

/**
 * Segments removed from JPEG originals: APP1 holds EXIF (with the GPS position phones record) and XMP,
 * APP13 holds IPTC, and COM holds free-text comments. Colour profiles (APP2) and Adobe's colour
 * transform flag (APP14) stay, because removing them changes how the image looks.
 */
const DROPPED_MARKERS = new Set([0xe1, 0xed, 0xfe])
const SOI = 0xd8
const SOS = 0xda
const EOI = 0xd9
const APP0 = 0xe0

/** An APP1 segment whose EXIF block holds the orientation and nothing else. */
function orientationSegment(orientation: number): Uint8Array {
  // biome-ignore format: one TIFF field per line is easier to check against the spec.
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF header, first IFD at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT
    0x00, 0x00, 0x00, 0x00, // no further IFD
  ]
  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]
  const length = 2 + exifHeader.length + tiff.length
  return new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff, ...exifHeader, ...tiff])
}

/**
 * Removes metadata from a JPEG without re-encoding it, so the picture is bit-for-bit what was uploaded.
 * Only the segments before the image data are touched. Anything malformed is returned unchanged rather
 * than risk damaging a file the decoder accepted.
 */
export function stripJpegMetadata(bytes: Bytes): Bytes {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) return bytes
  const orientation = jpegOrientation(bytes)
  const kept: Uint8Array[] = [bytes.subarray(0, 2)]
  let removed = false
  let offset = 2
  for (;;) {
    if (offset + 2 > bytes.length || bytes[offset] !== 0xff) return bytes
    const marker = bytes[offset + 1] ?? 0
    // Padding between segments.
    if (marker === 0xff) {
      offset += 1
      continue
    }
    if (marker === SOS || marker === EOI) {
      kept.push(bytes.subarray(offset))
      break
    }
    // Markers without a length don't belong before the image data.
    if (marker === SOI || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return bytes
    if (offset + 4 > bytes.length) return bytes
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)
    const end = offset + 2 + length
    if (length < 2 || end > bytes.length) return bytes
    if (DROPPED_MARKERS.has(marker)) removed = true
    else kept.push(bytes.subarray(offset, end))
    offset = end
  }
  if (!removed) return bytes

  // Without the orientation, phone photos would show sideways. JFIF wants its APP0 first, so the new
  // segment goes after it when there is one.
  if (orientation !== null && orientation !== 1) {
    const afterApp0 = kept[1]?.[1] === APP0 ? 2 : 1
    kept.splice(afterApp0, 0, orientationSegment(orientation))
  }
  const total = kept.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let at = 0
  for (const part of kept) {
    result.set(part, at)
    at += part.length
  }
  return result
}
