import sharp from 'sharp'
import type { ImageProcessor } from './images'

export interface SharpOptions {
  /** Refuses to decode anything larger, so a small file can't expand into gigabytes of pixels. */
  maxPixels: number
}

/**
 * sharp (libvips) for Bun and Docker. Imported only by the Bun entry point, so its native binary never
 * reaches the Worker bundle.
 */
export function createSharpProcessor({ maxPixels }: SharpOptions): ImageProcessor {
  // The cache helps servers that resize the same file repeatedly. Uploads are resized once, so it would
  // only hold memory. One thread per image keeps a burst of uploads from saturating every core.
  sharp.cache(false)
  sharp.concurrency(1)

  const open = (bytes: Uint8Array) =>
    sharp(bytes, { limitInputPixels: maxPixels, failOn: 'error', autoOrient: true })

  return {
    async info(bytes) {
      try {
        const metadata = await sharp(bytes, { failOn: 'error' }).metadata()
        const { width, height } = metadata.autoOrient
        return width > 0 && height > 0 ? { width, height } : null
      } catch {
        return null
      }
    },

    async resize(bytes, { width, format, quality }) {
      let pipeline = open(bytes).resize({ width, withoutEnlargement: true })
      switch (format) {
        case 'webp':
          pipeline = pipeline.webp({ quality })
          break
        case 'avif':
          // Effort 4 of 9: most of the size saving for a fraction of the encoding time.
          pipeline = pipeline.avif({ quality, effort: 4 })
          break
        case 'jpeg':
          pipeline = pipeline.jpeg({ quality, mozjpeg: true })
          break
        case 'png':
          pipeline = pipeline.png({ compressionLevel: 9 })
          break
      }
      const { data, info } = await pipeline.toBuffer({ resolveWithObject: true })
      // Copied into a plain ArrayBuffer: Node's Buffer may sit on a shared pool.
      return { bytes: new Uint8Array(data), ...pick(info) }
    },
  }
}

const pick = (info: { width: number; height: number }) => ({
  width: info.width,
  height: info.height,
})
