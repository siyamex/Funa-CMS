import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import { stripJpegMetadata } from '../src/media/metadata'
import { etagMatches, parseRange } from '../src/media/range'
import { isAnimated, jpegOrientation, sniffUpload } from '../src/media/sniff'
import { MEDIA_KEY_PATTERN } from '../src/media/storage'
import { cleanFilename, keyNameFor, variantWidths } from '../src/services/media'

const text = (value: string) => new TextEncoder().encode(value)
const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...text(part)] : part)))
const u32 = (value: number) => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
]
const ftyp = (major: string, ...compatible: string[]) =>
  bytes(u32(16 + compatible.length * 4), 'ftyp', major, [0, 0, 0, 0], ...compatible)

const solid = () => sharp({ create: { width: 40, height: 20, channels: 3, background: '#36c' } })

describe('sniffUpload', () => {
  test('recognises each image format from real encoder output', async () => {
    expect(sniffUpload(new Uint8Array(await solid().jpeg().toBuffer()))).toBe('image/jpeg')
    expect(sniffUpload(new Uint8Array(await solid().png().toBuffer()))).toBe('image/png')
    expect(sniffUpload(new Uint8Array(await solid().gif().toBuffer()))).toBe('image/gif')
    expect(sniffUpload(new Uint8Array(await solid().webp().toBuffer()))).toBe('image/webp')
    expect(sniffUpload(new Uint8Array(await solid().avif().toBuffer()))).toBe('image/avif')
  })

  test('recognises audio, video and PDF headers', () => {
    expect(sniffUpload(bytes('%PDF-1.7\n'))).toBe('application/pdf')
    expect(sniffUpload(bytes('RIFF', [0, 0, 0, 0], 'WAVE', 'fmt '))).toBe('audio/wav')
    expect(sniffUpload(bytes('OggS', [0, 2]))).toBe('audio/ogg')
    expect(sniffUpload(bytes('ID3', [4, 0, 0]))).toBe('audio/mpeg')
    expect(sniffUpload(bytes([0xff, 0xfb, 0x90, 0x00]))).toBe('audio/mpeg')
    expect(sniffUpload(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], 'webm'))).toBe(
      'video/webm',
    )
    expect(sniffUpload(ftyp('isom', 'isom', 'avc1'))).toBe('video/mp4')
    expect(sniffUpload(ftyp('mp42'))).toBe('video/mp4')
    expect(sniffUpload(ftyp('M4A ', 'M4A ', 'mp42'))).toBe('audio/mp4')
    expect(sniffUpload(ftyp('mif1', 'mif1', 'avif'))).toBe('image/avif')
  })

  test('recognises font files by their headers, whatever they’re called', () => {
    expect(sniffUpload(bytes('wOF2', [0, 1, 0, 0]))).toBe('font/woff2')
    expect(sniffUpload(bytes('wOFF', [0, 1, 0, 0]))).toBe('font/woff')
    expect(sniffUpload(bytes('OTTO', [0, 9]))).toBe('font/otf')
    expect(sniffUpload(bytes([0x00, 0x01, 0x00, 0x00, 0x00, 0x0c]))).toBe('font/ttf')
    expect(sniffUpload(bytes('true', [0, 9]))).toBe('font/ttf')
  })

  test('refuses formats that can carry script or that browsers cannot show', () => {
    const refused = {
      svg: bytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      html: bytes('<!doctype html><script>alert(1)</script>'),
      'svg after a byte-order mark': bytes([0xef, 0xbb, 0xbf], '<svg/>'),
      'plain text': bytes('hello'),
      'Matroska video': bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x88], 'matroska'),
      HEIC: ftyp('heic', 'mif1', 'heic'),
      'HEIF without AVIF': ftyp('mif1', 'mif1', 'heic'),
      QuickTime: ftyp('qt  '),
      'AAC with an ADTS header': bytes([0xff, 0xf1, 0x50, 0x80]),
      'RIFF of another form': bytes('RIFF', [0, 0, 0, 0], 'AVI '),
      'a truncated RIFF header': bytes('RIFF'),
      'an ftyp box too short to hold a brand': bytes(u32(8), 'ftyp'),
      empty: new Uint8Array(0),
    }
    for (const [label, sample] of Object.entries(refused)) {
      expect({ label, type: sniffUpload(sample) }).toEqual({ label, type: null })
    }
  })
})

/** A minimal JPEG whose only content is an EXIF block. */
function jpegWithExif(tiff: number[]): Uint8Array {
  const payload = [...text('Exif\0\0'), ...tiff]
  const length = payload.length + 2
  return bytes([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 255], payload, [0xff, 0xd9])
}

describe('jpegOrientation', () => {
  test('reads the orientation an encoder wrote', async () => {
    const rotated = await solid().jpeg().withMetadata({ orientation: 6 }).toBuffer()
    expect(jpegOrientation(new Uint8Array(rotated))).toBe(6)
    expect(jpegOrientation(new Uint8Array(await solid().jpeg().toBuffer()))).toBeNull()
  })

  test('reads big-endian EXIF too', () => {
    // MM, 42, IFD at 8, one entry: tag 0x0112, type SHORT, count 1, value 8.
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 8, 0, 0]
    expect(jpegOrientation(jpegWithExif(tiff))).toBe(8)
  })

  test('survives damaged or hostile headers without throwing', () => {
    const samples = [
      // An IFD offset far past the end.
      jpegWithExif([0x49, 0x49, 42, 0, 0xff, 0xff, 0xff, 0x7f]),
      // An entry count that runs past the end.
      jpegWithExif([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0xff, 0xff]),
      // An orientation outside 1 to 8.
      jpegWithExif([
        0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 99, 0, 0, 0,
      ]),
      // A segment claiming to be longer than the file.
      bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff], 'Exif\0\0II'),
      // A segment length below the minimum, which would otherwise loop forever.
      bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]),
      bytes([0xff, 0xd8]),
      bytes('not a jpeg'),
    ]
    for (const sample of samples) expect(jpegOrientation(sample)).toBeNull()
  })
})

describe('stripJpegMetadata', () => {
  const SECRET = 'Secret Street 12'
  const latin1 = (data: Uint8Array) => new TextDecoder('latin1').decode(data)
  /** Everything from the start of the image data on, which must survive untouched. */
  const imageData = (data: Uint8Array) => {
    const text = latin1(data)
    return data.subarray(text.indexOf('\xff\xda'))
  }

  const tagged = async (orientation: number) =>
    new Uint8Array(
      await solid()
        .jpeg()
        .withExif({
          IFD0: { ImageDescription: SECRET, Artist: SECRET },
          IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
        })
        .withMetadata({ orientation })
        .toBuffer(),
    )

  test('removes EXIF, GPS included, without re-encoding, and keeps the orientation', async () => {
    const original = await tagged(6)
    expect(latin1(original)).toContain(SECRET)
    const stripped = stripJpegMetadata(original)
    expect(latin1(stripped)).not.toContain(SECRET)
    expect(latin1(stripped)).not.toContain('GPS')
    expect(jpegOrientation(stripped)).toBe(6)
    expect(imageData(stripped)).toEqual(imageData(original))
    const decoded = await sharp(stripped).metadata()
    expect([decoded.autoOrient.width, decoded.autoOrient.height]).toEqual([20, 40])
    expect(decoded.exif === undefined || !latin1(decoded.exif).includes(SECRET)).toBe(true)
  })

  test('adds no EXIF back when the photo was upright', async () => {
    const stripped = stripJpegMetadata(await tagged(1))
    expect(latin1(stripped)).not.toContain('Exif')
    expect(jpegOrientation(stripped)).toBeNull()
  })

  test('keeps the colour profile', async () => {
    const withProfile = new Uint8Array(
      await solid()
        .jpeg()
        .withIccProfile('p3')
        .withExif({ IFD0: { Artist: SECRET } })
        .toBuffer(),
    )
    const stripped = stripJpegMetadata(withProfile)
    expect(latin1(stripped)).toContain('ICC_PROFILE')
    expect(latin1(stripped)).not.toContain(SECRET)
    expect((await sharp(stripped).metadata()).icc).toBeDefined()
  })

  test('removes comments too', () => {
    const comment = [...text(`made at ${SECRET}`)]
    const length = comment.length + 2
    const jpeg = bytes(
      [0xff, 0xd8, 0xff, 0xfe, length >> 8, length & 255],
      comment,
      [0xff, 0xda, 0, 2, 0xff, 0xd9],
    )
    const stripped = stripJpegMetadata(jpeg)
    expect(latin1(stripped)).not.toContain(SECRET)
    expect([...stripped]).toEqual([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9])
  })

  test('returns the same bytes when there is nothing to remove or the file is malformed', async () => {
    const clean = new Uint8Array(await solid().jpeg().toBuffer())
    expect(stripJpegMetadata(clean)).toBe(clean)
    const truncated = (await tagged(6)).slice(0, 30)
    expect(stripJpegMetadata(truncated)).toBe(truncated)
    const noImage = bytes([0xff, 0xd8, 0xff, 0xe1, 0, 8], 'Exif\0\0')
    expect(stripJpegMetadata(noImage)).toBe(noImage)
    const notJpeg = bytes('GIF89a')
    expect(stripJpegMetadata(notJpeg)).toBe(notJpeg)
  })
})

describe('isAnimated', () => {
  test('detects animation flags in each format', () => {
    const vp8x = (flags: number) =>
      bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0, flags, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(isAnimated(vp8x(0x02), 'image/webp')).toBe(true)
    expect(isAnimated(vp8x(0x10), 'image/webp')).toBe(false)

    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const chunk = (type: string, length: number) => [
      ...u32(length),
      ...text(type),
      ...new Array(length + 4).fill(0),
    ]
    expect(isAnimated(bytes(signature, chunk('IHDR', 13), chunk('acTL', 8)), 'image/png')).toBe(
      true,
    )
    expect(isAnimated(bytes(signature, chunk('IHDR', 13), chunk('IDAT', 2)), 'image/png')).toBe(
      false,
    )
    // An acTL after the image data doesn't make an APNG.
    expect(
      isAnimated(
        bytes(signature, chunk('IHDR', 13), chunk('IDAT', 2), chunk('acTL', 8)),
        'image/png',
      ),
    ).toBe(false)

    expect(isAnimated(ftyp('avis', 'avif'), 'image/avif')).toBe(true)
    expect(isAnimated(ftyp('avif'), 'image/avif')).toBe(false)
    expect(isAnimated(bytes('GIF89a'), 'image/gif')).toBe(true)
    expect(isAnimated(bytes([0xff, 0xd8, 0xff]), 'image/jpeg')).toBe(false)
  })

  test('a PNG chunk length that overflows the file ends the walk', () => {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    expect(isAnimated(bytes(signature, u32(0xffffffff), 'IHDR'), 'image/png')).toBe(false)
  })
})

describe('parseRange', () => {
  const cases: [string | undefined, number, ReturnType<typeof parseRange>][] = [
    [undefined, 100, { kind: 'whole' }],
    ['bytes=0-9', 100, { kind: 'partial', range: { offset: 0, length: 10 } }],
    ['bytes=90-', 100, { kind: 'partial', range: { offset: 90, length: 10 } }],
    ['bytes=90-500', 100, { kind: 'partial', range: { offset: 90, length: 10 } }],
    ['bytes=-10', 100, { kind: 'partial', range: { offset: 90, length: 10 } }],
    ['bytes=-500', 100, { kind: 'partial', range: { offset: 0, length: 100 } }],
    ['BYTES=5-5', 100, { kind: 'partial', range: { offset: 5, length: 1 } }],
    ['bytes=100-', 100, { kind: 'unsatisfiable' }],
    ['bytes=-0', 100, { kind: 'unsatisfiable' }],
    ['bytes=0-', 0, { kind: 'unsatisfiable' }],
    ['bytes=-5', 0, { kind: 'unsatisfiable' }],
    // Malformed or unsupported: the whole file, as the RFC asks.
    ['bytes=9-0', 100, { kind: 'whole' }],
    ['bytes=-', 100, { kind: 'whole' }],
    ['bytes=0-1,5-6', 100, { kind: 'whole' }],
    ['items=0-1', 100, { kind: 'whole' }],
    ['bytes=1e3-', 100, { kind: 'whole' }],
    ['bytes=99999999999999999999-', 100, { kind: 'whole' }],
  ]
  test.each(cases)('%p of %p bytes', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected)
  })
})

describe('etagMatches', () => {
  test('compares weak and strong forms and lists', () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true)
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true)
    expect(etagMatches('"x", "abc"', '"abc"')).toBe(true)
    expect(etagMatches('*', '"abc"')).toBe(true)
    expect(etagMatches('"abd"', '"abc"')).toBe(false)
    expect(etagMatches(undefined, '"abc"')).toBe(false)
    expect(etagMatches('"abc"', null)).toBe(false)
  })
})

describe('file names', () => {
  test('cleanFilename keeps the last path segment and drops spoofing characters', () => {
    expect(cleanFilename('C:\\Users\\me\\photo.jpg')).toBe('photo.jpg')
    expect(cleanFilename('../../etc/passwd')).toBe('passwd')
    expect(cleanFilename('invoice\u202Egpj.exe')).toBe('invoicegpj.exe')
    expect(cleanFilename('\0bad\u0007name.png')).toBe('badname.png')
    expect(cleanFilename('   ')).toBe('upload')
    expect(cleanFilename('')).toBe('upload')
    expect(cleanFilename('a'.repeat(300)).length).toBe(255)
    // Never splits an emoji's surrogate pair at the limit.
    const trimmed = cleanFilename(`${'a'.repeat(254)}😀`)
    expect(trimmed).toBe('a'.repeat(254))
  })

  test('keyNameFor makes a key-safe slug in any script', () => {
    expect(keyNameFor('Summer Picnic.JPG')).toBe('summer-picnic')
    expect(keyNameFor('عکس تابستان.jpg')).toBe('عکس-تابستان')
    expect(keyNameFor('.hidden')).toBe('hidden')
    expect(keyNameFor('!!!.png')).toBe('file')
    const long = keyNameFor(`${'word '.repeat(40)}.png`)
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long.endsWith('-')).toBe(false)
  })

  test('every generated name fits the key pattern, with a resized suffix too', () => {
    const id = '01JC3Z8Y9K4M5N6P7Q8R9S0T1V'
    for (const name of [
      'Summer Picnic.JPG',
      'عکس تابستان.jpg',
      '!!!.png',
      `${'x'.repeat(200)}.png`,
    ]) {
      const base = `2026/11/${id}/${keyNameFor(name)}`
      expect(MEDIA_KEY_PATTERN.test(`${base}.jpg`)).toBe(true)
      expect(MEDIA_KEY_PATTERN.test(`${base}-1920w.avif`)).toBe(true)
    }
  })

  test('the key pattern refuses anything that could escape a folder or change type', () => {
    const id = '01JC3Z8Y9K4M5N6P7Q8R9S0T1V'
    const refused = [
      `2026/11/${id}/../../secret.jpg`,
      `../2026/11/${id}/a.jpg`,
      `2026/11/${id}/a.html`,
      `2026/11/${id}/a.svg`,
      `2026/11/${id}/a.JPG`,
      `2026/11/${id}/.jpg`,
      `2026/11/${id}/-a.jpg`,
      `2026/11/${id.toLowerCase()}/a.jpg`,
      `2026/11/a.jpg`,
      `2026/11/${id}/a/b.jpg`,
      `2026/11/${id}/a.jpg\0`,
      `2026\\11\\${id}\\a.jpg`,
    ]
    for (const key of refused)
      expect({ key, ok: MEDIA_KEY_PATTERN.test(key) }).toEqual({ key, ok: false })
  })
})

describe('variantWidths', () => {
  const widths = [320, 640, 1280, 1920]
  test('never enlarges, and covers the original size when it is the widest that fits', () => {
    expect(variantWidths(widths, 1000)).toEqual([320, 640, 1000])
    expect(variantWidths(widths, 5000)).toEqual([320, 640, 1280, 1920])
    expect(variantWidths(widths, 1920)).toEqual([320, 640, 1280, 1920])
    expect(variantWidths(widths, 320)).toEqual([320])
    expect(variantWidths(widths, 100)).toEqual([100])
    expect(variantWidths([1920, 320], 640)).toEqual([320, 640])
    expect(variantWidths([], 1000)).toEqual([])
  })
})
