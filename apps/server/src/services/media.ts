import type { Media } from '@funa-cms/db'
import { atomicWrite, commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  can,
  canDeleteMedia,
  canEditMedia,
  type ImageVariantSettings,
  type MediaKind,
  type MediaListQuery,
  type MediaUpdateInput,
  type MediaUploadFields,
  type MediaVariant,
  mediaKindOf,
  newId,
  settingsDefaults,
  settingsSchemas,
  slugify,
  type UploadMimeType,
  uploadMimeTypes,
  uploadTypes,
} from '@funa-cms/shared'
import { and, desc, eq, like, lt, not, or, type SQL, sql } from 'drizzle-orm'
import { bumpTags, cacheTags } from '../cache/tags'
import type { ServerConfig } from '../config'
import { ApiError } from '../errors'
import { type ImageInfo, variantExtensions, variantMimeTypes } from '../media/images'
import { stripJpegMetadata } from '../media/metadata'
import { isAnimated, sniffUpload } from '../media/sniff'
import type { Bytes, MediaStorage } from '../media/storage'
import type { Runtime } from '../runtime'

/**
 * Larger than any camera sold today (about 60 megapixels), and small enough that decoding one can't
 * exhaust memory. Each pixel costs 4 bytes once decoded, so this is about 240 MB at worst.
 */
export const MAX_IMAGE_PIXELS = 60_000_000
const MAX_FILENAME_LENGTH = 255
/** Leaves room in the key for `-1920w` and the extension within the key pattern's 80 characters. */
const MAX_KEY_NAME_LENGTH = 60

export interface MediaContext {
  runtime: Runtime
  actor: Actor
  waitUntil?: ((work: Promise<unknown>) => void) | undefined
}

const deferOptions = (waitUntil: MediaContext['waitUntil']) => (waitUntil ? { waitUntil } : {})

const notFound = () => new ApiError(404, 'media_not_found', 'Media not found')
const forbidden = () => new ApiError(403, 'forbidden', 'You do not have permission to do this')

function requireStorage(runtime: Runtime): MediaStorage {
  const { storage } = runtime.media
  if (!storage) {
    throw new ApiError(503, 'media_unavailable', 'File storage is not set up on this server')
  }
  return storage
}

/** Everyone who can add to the library may browse it. */
export const canBrowseLibrary = (actor: Actor) =>
  can(actor.role, 'media.upload') || can(actor.role, 'media.edit.any')

// Control characters, and the bidirectional overrides that make `photo\u202Egpj.exe` display as
// `photoexe.jpg`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target here.
const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** The name shown in the library. Display only: storage keys and file types never come from it. */
export function cleanFilename(raw: string): string {
  const base = raw.split(/[\\/]/).at(-1) ?? ''
  const cleaned = base.normalize('NFC').replace(UNSAFE_NAME_CHARACTERS, '').trim()
  let result = ''
  for (const character of cleaned) {
    if (result.length + character.length > MAX_FILENAME_LENGTH) break
    result += character
  }
  return result || 'upload'
}

/** The readable part of a storage key, such as `summer-picnic` from `Summer Picnic.JPG`. */
export function keyNameFor(filename: string): string {
  const dot = filename.lastIndexOf('.')
  const stem = dot > 0 ? filename.slice(0, dot) : filename
  let name = ''
  for (const character of slugify(stem)) {
    if (name.length + character.length > MAX_KEY_NAME_LENGTH) break
    name += character
  }
  name = name.replace(/-+$/, '')
  return name || 'file'
}

/** Each segment is percent-encoded, so names in any script make valid URLs. */
export function mediaUrl(config: ServerConfig, key: string): string {
  const base = config.media.publicUrl ?? `${config.baseUrl}/media`
  return `${base}/${key.split('/').map(encodeURIComponent).join('/')}`
}

const keyPrefix = (now: Date) =>
  `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`

async function sha256Hex(bytes: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A missing or damaged setting falls back to the defaults, so uploads keep working. */
async function readImageSettings(runtime: Runtime): Promise<ImageVariantSettings> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'media.images'))
  if (!row) return settingsDefaults['media.images']
  const parsed = settingsSchemas['media.images'].safeParse(row.value)
  if (parsed.success) return parsed.data
  console.error('[media] Ignoring the invalid media.images setting')
  return settingsDefaults['media.images']
}

/**
 * The widths to make, narrowest first. Images are never enlarged, but when a configured width is at
 * least as wide as the original, the original's own width is made instead, so the full-size image also
 * exists in each modern format.
 */
export function variantWidths(configured: readonly number[], originalWidth: number): number[] {
  const widths = new Set(configured.filter((width) => width < originalWidth))
  if (configured.some((width) => width >= originalWidth)) widths.add(originalWidth)
  return [...widths].sort((a, b) => a - b)
}

const sameFormat = (mimeType: UploadMimeType, format: keyof typeof variantMimeTypes) =>
  variantMimeTypes[format] === mimeType

interface VariantJob {
  runtime: Runtime
  storage: MediaStorage
  bytes: Bytes
  mimeType: UploadMimeType
  dimensions: ImageInfo
  keyBase: string
  /** Every key handed to storage, so a failed upload can remove what it left behind. */
  written: string[]
}

/**
 * Makes the resized copies. A copy the processor can't make is logged and the upload goes ahead with
 * none, because the original is still usable. A failure to store one fails the upload, like the original.
 */
async function makeVariants(job: VariantJob): Promise<MediaVariant[]> {
  const { runtime, storage, bytes, mimeType, dimensions, keyBase, written } = job
  const images = runtime.media.images
  if (!images || isAnimated(bytes, mimeType)) return []
  const settings = await readImageSettings(runtime)
  if (settings.formats.length === 0) return []

  const variants: MediaVariant[] = []
  // One at a time: each holds a decoded image in memory, and a Worker has 128 MB in all.
  for (const width of variantWidths(settings.widths, dimensions.width)) {
    for (const format of settings.formats) {
      // A same-format copy at full size would just repeat the original.
      if (width === dimensions.width && sameFormat(mimeType, format)) continue
      let resized: Awaited<ReturnType<typeof images.resize>>
      try {
        resized = await images.resize(bytes, { width, format, quality: settings.quality })
      } catch (error) {
        console.error(`[media] Could not resize to ${width}px ${format}. Keeping no copies.`, error)
        const made = variants.map((variant) => variant.key)
        await storage.delete(made).catch(() => {})
        written.splice(0, written.length, ...written.filter((key) => !made.includes(key)))
        return []
      }
      const key = `${keyBase}-${width}w.${variantExtensions[format]}`
      written.push(key)
      await storage.put(key, resized.bytes, variantMimeTypes[format])
      variants.push({
        format,
        width: resized.width,
        height: resized.height,
        size: resized.bytes.length,
        key,
        url: mediaUrl(runtime.config, key),
      })
    }
  }
  return variants
}

/** What the API returns. Storage details stay private, and URLs follow the current configuration. */
export function mediaResponse(config: ServerConfig, row: Media) {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    kind: mediaKindOf(row.mimeType),
    size: row.size,
    width: row.width,
    height: row.height,
    altText: row.altText,
    caption: row.caption,
    url: mediaUrl(config, row.storageKey),
    variants: row.variants.map((variant) => ({
      format: variant.format,
      width: variant.width,
      height: variant.height,
      size: variant.size,
      url: mediaUrl(config, variant.key),
    })),
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
export type MediaResponse = ReturnType<typeof mediaResponse>

export interface StoreMediaInput {
  bytes: Bytes
  /** The name shown in the library. It's cleaned here, and never decides the file's type. */
  filename: string
  altText: string | null
  caption: string | null
  /** Who the library credits. The acting person by default. */
  uploadedBy?: string | null
  createdAt?: Date
}

export interface StoreMediaOptions {
  /** Run `media:onUpload` for plugins. Imports turn it off, as they do for publishing hooks. */
  announce?: boolean
  /** Hand back a file already in the library with exactly these bytes, rather than storing a copy. */
  reuseIdentical?: boolean
  /**
   * The id to give it, for a site import, so what points at the file still does. Must be free: a new
   * one is made when it isn't given.
   */
  id?: string
}

/**
 * Checks, stores and records one file: the type comes from its bytes, location data leaves photos,
 * images get their resized copies, and plugins may change or refuse it first. Throws `ApiError` for a
 * file that can't be in the library.
 */
export async function storeMedia(
  context: MediaContext,
  input: StoreMediaInput,
  options: StoreMediaOptions = {},
): Promise<{ row: Media; reused: boolean }> {
  const { runtime, actor, waitUntil } = context
  const { announce = true, reuseIdentical = false } = options
  const storage = requireStorage(runtime)
  const { maxUploadBytes } = runtime.config.media
  const received = input.bytes

  if (received.length === 0) throw new ApiError(400, 'empty_file', 'The file is empty')
  if (received.length > maxUploadBytes) {
    throw new ApiError(413, 'file_too_large', 'The file is too large', { maxBytes: maxUploadBytes })
  }
  const mimeType = sniffUpload(received)
  if (!mimeType) {
    throw new ApiError(415, 'unsupported_media_type', 'This type of file cannot be uploaded', {
      accepted: uploadMimeTypes,
    })
  }
  // Phones record where each photo was taken. Published as is, that's often someone's home address.
  const bytes = mimeType === 'image/jpeg' ? stripJpegMetadata(received) : received
  const { extension, kind } = uploadTypes[mimeType]
  const checksum = await sha256Hex(bytes)

  const { db, schema } = commonQueries(runtime.handle)
  if (reuseIdentical) {
    const [same] = await db
      .select()
      .from(schema.media)
      .where(and(eq(schema.media.checksum, checksum), eq(schema.media.mimeType, mimeType)))
      .limit(1)
    if (same) return { row: same, reused: true }
  }

  let dimensions: ImageInfo | null = null
  if (kind === 'image' && runtime.media.images) {
    dimensions = await runtime.media.images.info(bytes, mimeType)
    if (!dimensions) {
      throw new ApiError(415, 'invalid_image', 'This image is damaged or cannot be read')
    }
    if (dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) {
      throw new ApiError(413, 'image_too_large', 'This image has too many pixels', {
        maxPixels: MAX_IMAGE_PIXELS,
      })
    }
  }

  // Before anything is stored, so a plugin refusing the upload costs nothing to undo.
  const draft = await runtime.hooks.applyFilters(
    'media:beforeUpload',
    {
      filename: cleanFilename(input.filename),
      altText: input.altText || null,
      caption: input.caption || null,
    },
    {
      mimeType,
      size: bytes.length,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
      actor,
    },
  )

  const id = options.id ?? newId()
  const keyBase = `${keyPrefix(new Date())}/${id}/${keyNameFor(draft.filename)}`
  const key = `${keyBase}.${extension}`
  const written: string[] = []
  try {
    written.push(key)
    await storage.put(key, bytes, mimeType)
    const variants = dimensions
      ? await makeVariants({ runtime, storage, bytes, mimeType, dimensions, keyBase, written })
      : []

    const [row] = await db
      .insert(schema.media)
      .values({
        id,
        filename: draft.filename,
        mimeType,
        size: bytes.length,
        width: dimensions?.width ?? null,
        height: dimensions?.height ?? null,
        checksum,
        url: mediaUrl(runtime.config, key),
        storageProvider: storage.provider,
        storageKey: key,
        altText: draft.altText,
        caption: draft.caption,
        variants,
        uploadedBy: input.uploadedBy === undefined ? actor.id : input.uploadedBy,
        ...(input.createdAt ? { createdAt: input.createdAt, updatedAt: input.createdAt } : {}),
      })
      .returning()
    if (!row) throw new Error('The media row was not saved')

    if (announce) {
      runtime.hooks.deferAction('media:onUpload', { media: row, actor }, deferOptions(waitUntil))
    }
    return { row, reused: false }
  } catch (error) {
    // Nothing in the database points at these files, so they would never be cleaned up otherwise.
    await storage.delete(written).catch((cleanupError: unknown) => {
      console.error('[media] Could not remove the files of a failed upload', written, cleanupError)
    })
    throw error
  }
}

export async function uploadMedia(
  context: MediaContext,
  file: File,
  fields: MediaUploadFields,
): Promise<MediaResponse> {
  const { runtime } = context
  requireStorage(runtime)
  const { maxUploadBytes } = runtime.config.media
  // Checked before reading, so an oversized file isn't held in memory to be refused.
  if (file.size === 0) throw new ApiError(400, 'empty_file', 'The file is empty')
  if (file.size > maxUploadBytes) {
    throw new ApiError(413, 'file_too_large', 'The file is too large', { maxBytes: maxUploadBytes })
  }
  const { row } = await storeMedia(context, {
    bytes: new Uint8Array(await file.arrayBuffer()),
    filename: file.name,
    altText: fields.altText || null,
    caption: fields.caption || null,
  })
  return mediaResponse(runtime.config, row)
}

/** Escapes LIKE wildcards, so searching for "a_b" doesn't match "axb". */
const likeContains = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`

export async function listMedia(runtime: Runtime, actor: Actor, query: MediaListQuery) {
  const { db, schema } = commonQueries(runtime.handle)
  const { media } = schema
  const uploader = query.uploadedBy === 'me' ? actor.id : query.uploadedBy

  // MIME types are stored lower case, so a prefix match is exact on every engine.
  const ofKind = (kind: MediaKind): SQL | undefined =>
    kind === 'document'
      ? and(
          not(like(media.mimeType, 'image/%')),
          not(like(media.mimeType, 'video/%')),
          not(like(media.mimeType, 'audio/%')),
        )
      : like(media.mimeType, `${kind}/%`)

  const rows = await db
    .select()
    .from(media)
    .where(
      and(
        query.kind ? ofKind(query.kind) : undefined,
        uploader ? eq(media.uploadedBy, uploader) : undefined,
        query.search
          ? or(
              sql`lower(${media.filename}) like ${likeContains(query.search)} escape '\\'`,
              sql`lower(coalesce(${media.altText}, '')) like ${likeContains(query.search)} escape '\\'`,
            )
          : undefined,
        // Ids are ULIDs, which sort by creation time, so they make a stable cursor on their own.
        query.cursor ? lt(media.id, query.cursor) : undefined,
      ),
    )
    .orderBy(desc(media.id))
    .limit(query.limit + 1)

  const items = rows.slice(0, query.limit)
  return {
    items: items.map((row) => mediaResponse(runtime.config, row)),
    nextCursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
  }
}

async function findMedia(runtime: Runtime, id: string): Promise<Media> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db.select().from(schema.media).where(eq(schema.media.id, id))
  if (!row) throw notFound()
  return row
}

export async function getMedia(runtime: Runtime, id: string): Promise<MediaResponse> {
  return mediaResponse(runtime.config, await findMedia(runtime, id))
}

export async function updateMedia(
  context: MediaContext,
  id: string,
  input: MediaUpdateInput,
): Promise<MediaResponse> {
  const { runtime, actor } = context
  const existing = await findMedia(runtime, id)
  if (!canEditMedia(actor, existing)) throw forbidden()

  const changes = {
    ...(input.altText === undefined ? {} : { altText: input.altText || null }),
    ...(input.caption === undefined ? {} : { caption: input.caption || null }),
  }
  if (Object.keys(changes).length === 0) return mediaResponse(runtime.config, existing)

  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .update(schema.media)
    .set(changes)
    .where(eq(schema.media.id, id))
    .returning()
  if (!row) throw notFound()
  return mediaResponse(runtime.config, row)
}

/** Every stored object belonging to an upload: the original and its resized copies. */
export const storageKeysOf = (row: Pick<Media, 'storageKey' | 'variants'>) => [
  row.storageKey,
  ...row.variants.map((variant) => variant.key),
]

/**
 * Removes the row first, then the files. Posts using it as a featured image lose it, through the
 * foreign key. If removing the files fails they're orphaned, which is logged with their keys, rather
 * than leaving a row that points at missing files.
 */
export async function deleteMedia(context: MediaContext, id: string): Promise<void> {
  const { runtime, actor, waitUntil } = context
  const existing = await findMedia(runtime, id)
  if (!canDeleteMedia(actor, existing)) throw forbidden()

  const { schema } = commonQueries(runtime.handle)
  // An image may be the featured image of any number of posts, which lose it here. Checking which ones
  // first would race with a post choosing it, and deletes are rare, so every cached post goes.
  const isImage = mediaKindOf(existing.mimeType) === 'image'
  const results = await atomicWrite(runtime.handle, (db) => [
    db.delete(schema.media).where(eq(schema.media.id, id)).returning(),
    ...(isImage ? [bumpTags(db, schema, [cacheTags.allPosts, cacheTags.postLists])] : []),
  ])
  const [row] = results[0] as Media[]
  if (!row) throw notFound()

  const keys = storageKeysOf(row)
  const { storage } = runtime.media
  if (storage?.provider === row.storageProvider) {
    await storage.delete(keys).catch((error: unknown) => {
      console.error('[media] Deleted the record but could not remove its files', keys, error)
    })
  } else {
    console.error(
      `[media] Deleted the record, but its files are in ${row.storageProvider} storage, which this server isn't using. Remove them there.`,
      keys,
    )
  }

  runtime.hooks.deferAction('media:onDelete', { media: row, actor }, deferOptions(waitUntil))
}

/** An image as pages show it: the original, its alt text and its resized copies. Null for other files. */
export function publicImage(config: ServerConfig, media: Media | undefined) {
  if (!media?.mimeType.startsWith('image/')) return null
  const response = mediaResponse(config, media)
  return {
    url: response.url,
    width: response.width,
    height: response.height,
    alt: response.altText ?? '',
    variants: response.variants,
  }
}
