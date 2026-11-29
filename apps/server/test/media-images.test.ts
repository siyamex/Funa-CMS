import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import { createCloudflareImagesProcessor, type ImagesBindingLike } from '../src/media/images'
import { createSharpProcessor } from '../src/media/sharp'
import { jpegOrientation, sniffUpload } from '../src/media/sniff'
import { MAX_IMAGE_PIXELS } from '../src/services/media'

const asBytes = (buffer: Buffer) => new Uint8Array(buffer)
const canvas = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#2a7' } })

/** Stored 400 by 200, flagged to display a quarter turn round: 200 by 400, as phones save photos. */
const sidewaysJpeg = async () =>
  asBytes(await canvas(400, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer())

describe('the sharp processor', () => {
  const processor = createSharpProcessor({ maxPixels: MAX_IMAGE_PIXELS })

  test('reports displayed dimensions, after EXIF rotation', async () => {
    expect(await processor.info(await sidewaysJpeg(), 'image/jpeg')).toEqual({
      width: 200,
      height: 400,
    })
    expect(
      await processor.info(asBytes(await canvas(30, 10).png().toBuffer()), 'image/png'),
    ).toEqual({ width: 30, height: 10 })
  })

  test('reports damaged images as unreadable', async () => {
    const jpeg = await sidewaysJpeg()
    expect(await processor.info(jpeg.subarray(0, 40), 'image/jpeg')).toBeNull()
    expect(await processor.info(new TextEncoder().encode('nope'), 'image/png')).toBeNull()
  })

  test('makes each format, upright, at the requested width', async () => {
    const source = await sidewaysJpeg()
    const expected = {
      webp: 'image/webp',
      avif: 'image/avif',
      jpeg: 'image/jpeg',
      png: 'image/png',
    }
    for (const [format, mimeType] of Object.entries(expected)) {
      const result = await processor.resize(source, {
        width: 100,
        format: format as keyof typeof expected,
        quality: 70,
      })
      expect({ format, type: sniffUpload(result.bytes) }).toEqual({
        format,
        type: mimeType as never,
      })
      expect({ format, width: result.width, height: result.height }).toEqual({
        format,
        width: 100,
        height: 200,
      })
      const decoded = await sharp(result.bytes).metadata()
      expect([decoded.width, decoded.height]).toEqual([100, 200])
    }
  })

  test('never enlarges', async () => {
    const small = asBytes(await canvas(50, 25).png().toBuffer())
    const result = await processor.resize(small, { width: 640, format: 'webp', quality: 70 })
    expect([result.width, result.height]).toEqual([50, 25])
  })

  test('copies carry no metadata, so no GPS position leaks', async () => {
    const tagged = asBytes(
      await canvas(64, 64)
        .jpeg()
        .withExif({ IFD0: { Artist: 'Someone', ImageDescription: 'Home' } })
        .withMetadata({ orientation: 3 })
        .toBuffer(),
    )
    expect(new TextDecoder('latin1').decode(tagged)).toContain('Exif')
    const copy = await processor.resize(tagged, { width: 32, format: 'jpeg', quality: 70 })
    expect(jpegOrientation(copy.bytes)).toBeNull()
    expect(new TextDecoder('latin1').decode(copy.bytes)).not.toContain('Exif')
  })

  test('refuses to decode more pixels than allowed', async () => {
    const strict = createSharpProcessor({ maxPixels: 1000 })
    const big = asBytes(await canvas(100, 100).png().toBuffer())
    await expect(strict.resize(big, { width: 50, format: 'webp', quality: 70 })).rejects.toThrow()
  })
})

/** A scripted binding: what Cloudflare would return, without the network. */
function fakeBinding(options: {
  info: (bytes: Uint8Array) => { format: string; width?: number; height?: number }
  output?: Uint8Array<ArrayBuffer>
}) {
  const calls: { transform?: unknown; output?: unknown }[] = []
  const readAll = (stream: ReadableStream<Uint8Array>) =>
    new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer))
  const binding: ImagesBindingLike = {
    async info(stream) {
      return options.info(await readAll(stream))
    },
    input() {
      const call: (typeof calls)[number] = {}
      calls.push(call)
      const transformer = {
        transform(transform: unknown) {
          call.transform = transform
          return transformer
        },
        async output(output: unknown) {
          call.output = output
          return {
            image: () =>
              new Response(options.output ?? new Uint8Array([1, 2, 3]))
                .body as ReadableStream<Uint8Array>,
          }
        },
      }
      return transformer
    },
  }
  return { binding, calls }
}

describe('the Cloudflare Images processor', () => {
  test('swaps stored dimensions for a sideways JPEG, which the binding reports unrotated', async () => {
    const { binding } = fakeBinding({
      info: () => ({ format: 'image/jpeg', width: 400, height: 200 }),
    })
    const processor = createCloudflareImagesProcessor(binding)
    expect(await processor.info(await sidewaysJpeg(), 'image/jpeg')).toEqual({
      width: 200,
      height: 400,
    })
    const upright = asBytes(await canvas(400, 200).jpeg().toBuffer())
    expect(await processor.info(upright, 'image/jpeg')).toEqual({ width: 400, height: 200 })
  })

  test('treats a binding error or missing dimensions as unreadable', async () => {
    const throwing = createCloudflareImagesProcessor({
      info: async () => {
        throw Object.assign(new Error('ERROR 9412: not an image'), { code: 9412 })
      },
      input: () => {
        throw new Error('unused')
      },
    })
    expect(await throwing.info(new Uint8Array([1]), 'image/png')).toBeNull()
    const { binding } = fakeBinding({ info: () => ({ format: 'image/svg+xml' }) })
    expect(
      await createCloudflareImagesProcessor(binding).info(new Uint8Array([1]), 'image/png'),
    ).toBeNull()
  })

  test('asks for a scale-down resize in the right format, then measures the result', async () => {
    const output = new Uint8Array([9, 9, 9])
    const { binding, calls } = fakeBinding({
      info: (bytes) =>
        bytes.length === 3 ? { format: 'image/avif', width: 640, height: 427 } : { format: 'x' },
      output,
    })
    const processor = createCloudflareImagesProcessor(binding)
    const result = await processor.resize(new Uint8Array(100), {
      width: 640,
      format: 'avif',
      quality: 61,
    })
    expect(calls).toEqual([
      {
        transform: { width: 640, fit: 'scale-down' },
        output: { format: 'image/avif', quality: 61 },
      },
    ])
    expect(result).toEqual({ bytes: output, width: 640, height: 427 })
  })

  test('fails if the binding returns something it cannot read back', async () => {
    const { binding } = fakeBinding({ info: () => ({ format: 'image/webp' }) })
    const processor = createCloudflareImagesProcessor(binding)
    await expect(
      processor.resize(new Uint8Array(10), { width: 320, format: 'webp', quality: 70 }),
    ).rejects.toThrow('cannot read back')
  })
})
