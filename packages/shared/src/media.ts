import { z } from 'zod'
import { idSchema, safeUrlSchema, textSchema } from './common'

export const storageProviders = ['local', 'r2', 's3'] as const
export type StorageProvider = (typeof storageProviders)[number]
export const storageProviderSchema = z.enum(storageProviders)

export const mimeTypeSchema = z
  .string()
  .max(127)
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/, 'Invalid MIME type')

export const mediaKinds = ['image', 'video', 'audio', 'document'] as const
export type MediaKind = (typeof mediaKinds)[number]
export const mediaKindSchema = z.enum(mediaKinds)

/**
 * Every file type an upload may be. The server decides the type from the file's first bytes and ignores
 * the name and the type the browser claims. SVG and HTML are absent on purpose: both can carry scripts.
 */
export const uploadTypes = {
  'image/jpeg': { extension: 'jpg', kind: 'image' },
  'image/png': { extension: 'png', kind: 'image' },
  'image/gif': { extension: 'gif', kind: 'image' },
  'image/webp': { extension: 'webp', kind: 'image' },
  'image/avif': { extension: 'avif', kind: 'image' },
  'video/mp4': { extension: 'mp4', kind: 'video' },
  'video/webm': { extension: 'webm', kind: 'video' },
  'audio/mpeg': { extension: 'mp3', kind: 'audio' },
  'audio/mp4': { extension: 'm4a', kind: 'audio' },
  'audio/ogg': { extension: 'ogg', kind: 'audio' },
  'audio/wav': { extension: 'wav', kind: 'audio' },
  'application/pdf': { extension: 'pdf', kind: 'document' },
  // Fonts for the site's own type, under Theme. Listed with documents in the library.
  'font/woff2': { extension: 'woff2', kind: 'document' },
  'font/woff': { extension: 'woff', kind: 'document' },
  'font/ttf': { extension: 'ttf', kind: 'document' },
  'font/otf': { extension: 'otf', kind: 'document' },
} as const satisfies Record<string, { extension: string; kind: MediaKind }>

export type UploadMimeType = keyof typeof uploadTypes
export const uploadMimeTypes = Object.keys(uploadTypes) as UploadMimeType[]

export const isUploadMimeType = (value: string): value is UploadMimeType =>
  Object.hasOwn(uploadTypes, value)

/** The font files a site may use for its own type, and the `format()` each is in `@font-face`. */
export const fontTypes = {
  'font/woff2': 'woff2',
  'font/woff': 'woff',
  'font/ttf': 'truetype',
  'font/otf': 'opentype',
} as const satisfies Partial<Record<UploadMimeType, string>>
export type FontMimeType = keyof typeof fontTypes
export const isFontMimeType = (value: string): value is FontMimeType =>
  Object.hasOwn(fontTypes, value)

/** The kind of a stored file, from its MIME type. Unknown types count as documents. */
export function mediaKindOf(mimeType: string): MediaKind {
  return isUploadMimeType(mimeType) ? uploadTypes[mimeType].kind : 'document'
}

export const variantFormats = ['webp', 'avif', 'jpeg', 'png'] as const
export type VariantFormat = (typeof variantFormats)[number]
export const variantFormatSchema = z.enum(variantFormats)

/** One generated rendition of an upload. `key` is what storage adapters need to delete it later. */
export const mediaVariantSchema = z.strictObject({
  format: variantFormatSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  size: z.number().int().nonnegative(),
  key: z.string().min(1).max(1024),
  url: safeUrlSchema,
})
export type MediaVariant = z.infer<typeof mediaVariantSchema>

export const mediaVariantsSchema = z.array(mediaVariantSchema)

const altTextSchema = textSchema.max(1000)
const captionSchema = textSchema.max(5000)

export const mediaUpdateSchema = z
  .strictObject({
    altText: altTextSchema.nullable(),
    caption: captionSchema.nullable(),
  })
  .partial()
export type MediaUpdateInput = z.infer<typeof mediaUpdateSchema>

/** The text fields sent alongside an uploaded file. Empty strings mean "none". */
export const mediaUploadFieldsSchema = z.strictObject({
  altText: altTextSchema.optional(),
  caption: captionSchema.optional(),
})
export type MediaUploadFields = z.infer<typeof mediaUploadFieldsSchema>

export const mediaListQuerySchema = z.object({
  kind: mediaKindSchema.optional(),
  /** `me` or a user id. */
  uploadedBy: z.union([z.literal('me'), idSchema]).optional(),
  search: textSchema.trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: idSchema.optional(),
})
export type MediaListQuery = z.infer<typeof mediaListQuerySchema>

export const MAX_VARIANT_WIDTH = 4096
export const MIN_VARIANT_WIDTH = 16
const MAX_VARIANT_WIDTHS = 8

/** The resized copies made of each uploaded image. Stored as the `media.images` setting. */
export const imageVariantSettingsSchema = z.strictObject({
  /** Target widths in pixels. Images are never enlarged, so smaller uploads get fewer copies. */
  widths: z
    .array(z.number().int().min(MIN_VARIANT_WIDTH).max(MAX_VARIANT_WIDTH))
    .max(MAX_VARIANT_WIDTHS)
    .refine((widths) => new Set(widths).size === widths.length, 'Widths must not repeat'),
  /** One copy per width in each format. An empty list turns resizing off. */
  formats: z
    .array(variantFormatSchema)
    .max(variantFormats.length)
    .refine((formats) => new Set(formats).size === formats.length, 'Formats must not repeat'),
  quality: z.number().int().min(1).max(100),
})
export type ImageVariantSettings = z.infer<typeof imageVariantSettingsSchema>
