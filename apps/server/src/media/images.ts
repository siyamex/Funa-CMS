import type { UploadMimeType, VariantFormat } from '@funa-cms/shared'
import { jpegOrientation, swapsDimensions } from './sniff'
import type { Bytes } from './storage'

export interface ImageInfo {
  /** As displayed, after any EXIF rotation. */
  width: number
  height: number
}

export interface ResizedImage extends ImageInfo {
  bytes: Bytes
}

export interface ResizeOptions {
  /** Never enlarges: an image narrower than this keeps its size. */
  width: number
  format: VariantFormat
  quality: number
}

/** Reads and resizes images. Bun uses sharp (`./sharp.ts`). Workers use the Cloudflare Images binding. */
export interface ImageProcessor {
  /** Null when the bytes can't be decoded as an image. */
  info(bytes: Uint8Array, mimeType: UploadMimeType): Promise<ImageInfo | null>
  /** Applies EXIF rotation and drops metadata, including any GPS position, from the copy. */
  resize(bytes: Uint8Array, options: ResizeOptions): Promise<ResizedImage>
}

export const variantMimeTypes: Record<VariantFormat, string> = {
  webp: 'image/webp',
  avif: 'image/avif',
  jpeg: 'image/jpeg',
  png: 'image/png',
}

export const variantExtensions: Record<VariantFormat, string> = {
  webp: 'webp',
  avif: 'avif',
  jpeg: 'jpg',
  png: 'png',
}

export const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })

interface ImageTransformerLike {
  transform(options: { width: number; fit: 'scale-down' }): ImageTransformerLike
  output(options: { format: string; quality: number }): Promise<{
    image(): ReadableStream<Uint8Array>
  }>
}

/** The parts of Cloudflare's `ImagesBinding` used here, so tests can supply their own. */
export interface ImagesBindingLike {
  info(stream: ReadableStream<Uint8Array>): Promise<{
    format: string
    width?: number
    height?: number
  }>
  input(stream: ReadableStream<Uint8Array>): ImageTransformerLike
}

/**
 * The Images binding on Workers, where sharp can't run. Resizing applies EXIF rotation, but `info`
 * reports stored dimensions, so the orientation is read here to report what visitors actually see.
 * Each copy is measured afterwards rather than predicted, because rounding differs between encoders.
 *
 * Cloudflare bills transformations past the free monthly allowance: one per copy made.
 */
export function createCloudflareImagesProcessor(binding: ImagesBindingLike): ImageProcessor {
  const measure = async (bytes: Uint8Array): Promise<ImageInfo | null> => {
    try {
      const result = await binding.info(streamOf(bytes))
      if (!result.width || !result.height) return null
      return { width: result.width, height: result.height }
    } catch {
      // The binding throws for anything it can't decode, which for this purpose means "not an image".
      return null
    }
  }

  return {
    async info(bytes, mimeType) {
      const stored = await measure(bytes)
      if (!stored) return null
      const swap = mimeType === 'image/jpeg' && swapsDimensions(jpegOrientation(bytes))
      return swap ? { width: stored.height, height: stored.width } : stored
    },

    async resize(bytes, { width, format, quality }) {
      const result = await binding
        .input(streamOf(bytes))
        .transform({ width, fit: 'scale-down' })
        .output({ format: variantMimeTypes[format], quality })
      const output = new Uint8Array(await new Response(result.image()).arrayBuffer())
      const size = await measure(output)
      if (!size) throw new Error('The Images binding returned an image it cannot read back')
      return { bytes: output, ...size }
    },
  }
}
