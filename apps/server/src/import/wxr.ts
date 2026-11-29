import type { Media, NewComment, Post, Taxonomy } from '@funa-cms/db'
import {
  atomicWrite,
  type CommonDatabase,
  type CommonQueries,
  commonQueries,
  constraintViolation,
} from '@funa-cms/db/common'
import {
  type Actor,
  type AstDoc,
  type AstNode,
  astDocSchema,
  autoloadSettingsKeys,
  type ImportKind,
  identifierSchema,
  isReservedFirstSegment,
  isSafeUrl,
  localeSchema,
  MAX_SLUG_LENGTH,
  mediaKindOf,
  type NavItem,
  navMenusSchema,
  newId,
  type PostMeta,
  type PostStatus,
  postTypeArchivePath,
  type Role,
  type SeoMeta,
  type SettingsValue,
  seoMetaSchema,
  settingsDefaults,
  settingsSchemas,
  slugify,
  slugSchema,
  termPath,
} from '@funa-cms/shared'
import {
  convertContent,
  type GalleryImage,
  plainText,
  readWxr,
  type WxrAuthor,
  type WxrComment,
  type WxrItem,
  type WxrSite,
  type WxrTerm,
  withoutSizeSuffix,
  wxrDate,
} from '@funa-cms/wxr-import'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { cacheTags, invalidate } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { MAX_THREAD_DEPTH } from '../services/comments'
import { storeMedia } from '../services/media'
import {
  addressTaken,
  renderContent,
  revisionFor,
  searchTextRow,
  updatePost,
} from '../services/posts'
import { redirectKey, redirectKeysOf, redirectRows } from '../services/redirects'
import { inSlices } from '../services/slices'
import {
  createMediaDownloader,
  filenameFromUrl,
  MediaFetchError,
  type MediaFetcher,
} from './media-download'

/**
 * Brings a WXR export into the database: people, categories, tags and other terms, posts and
 * pages with their comments, menus, and the site's title. The export is read as a stream and each
 * post is saved as it's read, with its revision and terms in one write, so a large site never sits in
 * memory and an import that stops halfway keeps what it finished.
 *
 * Every item is remembered in `import_records` by its old id, so running the same export again
 * brings in only what's new: things already imported are left as they are, including any changes made
 * to them since. Something deleted since is imported again, as importers usually do.
 *
 * The export is read twice. The first time brings in people and files, so that when posts are saved in
 * the second, their images, galleries, links to files and featured images can all point at the library,
 * whatever order the file has them in. Images a post uses from the old site that the export doesn't list
 * are fetched as they're found.
 *
 * The old site's addresses for what came across are remembered as redirects: its permalinks, its
 * `?p=21` and `?page_id=2` forms, its category, tag and author archives, attachment pages and files.
 *
 * Publishing and upload hooks don't run, since these posts were published long ago, and plugins that
 * announce new posts would otherwise announce the whole archive.
 */

export interface ImportTally {
  imported: number
  /** Already here, from an earlier run or made by hand, and left as they are. */
  existing: number
  skipped: number
}

export interface ImportNote {
  /** What the note is about, such as a post's title. Null for the import as a whole. */
  subject: string | null
  /** The item's address on the old site, when it had one. */
  link: string | null
  message: string
}

export interface ImportReport {
  /** Names the exported site, as it's remembered in the import records. */
  source: string
  users: ImportTally
  terms: ImportTally
  posts: ImportTally
  comments: ImportTally
  menus: ImportTally
  media: ImportTally
  /** Old addresses that now redirect to where their content is. */
  redirects: number
  /** The site settings taken from the export, such as `title`. */
  settings: string[]
  /** What was left out on purpose, by why. */
  skipped: Record<string, number>
  notes: ImportNote[]
  /** Notes past the limit, counted but not kept, so a huge import can't fill memory with them. */
  moreNotes: number
}

export interface WxrImportOptions {
  /** Who gets posts whose author isn't in the export. */
  fallbackAuthorId: string
  /** The role for people the export brings in. Exports don't say what role anyone had. */
  role?: Exclude<Role, 'super_admin'>
  /** Bring in pingbacks and trackbacks as comments as well. Off by default, since they're mostly noise. */
  includePingbacks?: boolean
  /** Names the exported site in the import records. Taken from the export's own address otherwise. */
  source?: string
  /** Bring in the old site's files. On by default, when the server has file storage. */
  includeMedia?: boolean
  /**
   * How files are fetched, given the exported site's own hosts. Downloads them, within the upload size
   * limit, by default.
   */
  mediaFetcher?: (ownHosts: readonly string[]) => MediaFetcher
  /** Called after each record, with the report so far. */
  onProgress?: (report: ImportReport) => void
  now?: () => Date
}

export class WxrImportError extends Error {
  override name = 'WxrImportError'
}

type WxrSource = Parameters<typeof readWxr>[0]
/** The export as text, or a way to open it, since it's read twice. */
export type ImportSource = string | (() => WxrSource)

const MAX_NOTES = 2000
/** Comments are written this many at a time, each with its import record. */
const COMMENT_BATCH = 50
const MAX_TITLE_LENGTH = 500
const MAX_EXCERPT_LENGTH = 5000
const MAX_TERM_NAME_LENGTH = 200
const MAX_MENU_DEPTH = 8
const MAX_LABEL_LENGTH = 200
/** Tries at an address with a number on the end, before a random one. */
const MAX_SLUG_TRIES = 50
/** The tagline blogging platforms give a new site, which isn't worth copying. */
const STOCK_TAGLINE = /^Just another \S+ site$/i
const REVISION_MESSAGE = 'Imported from a WXR export'
const MEDIA_REVISION_MESSAGE = 'Images brought in from the export'

/** Why the library refused a file, said for someone moving a site. */
const MEDIA_REFUSALS: Record<string, string> = {
  unsupported_media_type: 'this type of file can’t be in the library here.',
  invalid_image: 'the image is damaged or can’t be read.',
  image_too_large: 'the image has too many pixels.',
  file_too_large: 'it’s larger than uploads may be here (MEDIA_MAX_UPLOAD_MB).',
  empty_file: 'the old site sent an empty file.',
}

/** Languages written right to left, by their primary subtag. */
const RTL_LANGUAGES = new Set([
  'ar',
  'arc',
  'ckb',
  'dv',
  'fa',
  'he',
  'ku',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi',
])

/** The old site's own records, which describe the old site itself rather than its content. */
const INTERNAL_TYPES = new Set([
  'wp_block',
  'wp_template',
  'wp_template_part',
  'wp_global_styles',
  'wp_navigation',
  'wp_font_family',
  'wp_font_face',
  'custom_css',
  'customize_changeset',
  'oembed_cache',
  'user_request',
  'wp_pattern',
])
const INTERNAL_TAXONOMIES = new Set([
  'wp_theme',
  'wp_template_part_area',
  'wp_pattern_category',
  'link_category',
])

const SKIP = {
  mediaOff: 'Files, since bringing them in was turned off',
  noStorage: 'Files, since this server has no file storage set up',
  mediaFailed: 'Files that couldn’t be brought in',
  revisions: 'Earlier revisions, which the export keeps as separate items',
  autoDrafts: 'Drafts the old site started on its own and nobody wrote',
  trash: 'Posts in the trash',
  internals: 'The old site’s own templates, styles and settings',
  postFormats: 'Post formats, which aren’t used here',
  noLogin: 'People without a login name',
  noId: 'Items without an id, which couldn’t be remembered for the next run',
  noTermName: 'Terms without a usable name',
  pingbacks: 'Pingbacks and trackbacks',
  emptyComments: 'Empty comments',
  unsavedMenuItems: 'Menu items the old site hadn’t saved',
  menuItemsWithoutTarget: 'Menu items whose page or link wasn’t imported',
  menuItemsWithoutMenu: 'Menu items that weren’t in a menu',
  invalidContent: 'Posts whose content couldn’t be converted',
  type: (type: string) => `Items of type “${type}”, which isn’t set up here`,
  taxonomy: (taxonomy: string) => `Terms in “${taxonomy}”, which can’t be set up here`,
  commentType: (type: string) => `Comments of type “${type}”`,
} as const

const emailSchema = z.email().max(254)
const httpUrlSchema = z.url({ protocol: /^https?$/ }).max(2048)

const tally = (): ImportTally => ({ imported: 0, existing: 0, skipped: 0 })

/** Text on one line: tags dropped, entities decoded, runs of whitespace made one space. */
const line = (html: string) => plainText(html).replace(/\s+/g, ' ').trim()

/** Cuts text to a length without splitting a character made of two UTF-16 units. */
function cut(text: string, length: number): string {
  if (text.length <= length) return text
  let out = ''
  for (const character of text) {
    if (out.length + character.length > length) break
    out += character
  }
  return out
}

/**
 * An old slug as one here: exports percent-encode letters outside ASCII, and allow
 * underscores, which slugs here don't. Empty when nothing usable is left.
 */
export function wxrSlug(value: string): string {
  let decoded = value
  try {
    decoded = decodeURIComponent(value)
  } catch {
    // A stray % that doesn't start an escape: the slug is taken as written.
  }
  const lowered = decoded.normalize('NFC').toLowerCase()
  return slugSchema.safeParse(lowered).success ? lowered : slugify(decoded)
}

/** A slug with `suffix` on the end, shortened first so the whole stays within the limit. */
function withSuffix(base: string, suffix: string): string {
  return `${cut(base, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`
}

/** An address on the old site, compared without its scheme, `www.` or trailing slash. */
function linkKey(url: string): string | null {
  try {
    const parsed = new URL(url)
    const host = parsed.host.toLowerCase().replace(/^www\./, '')
    const path = decodeURIComponent(parsed.pathname).replace(/\/+$/, '')
    return `${host}${path}${parsed.search}`
  } catch {
    return null
  }
}

function decodeSafely(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const first = (meta: Record<string, string[]>, key: string) => meta[key]?.[0]?.trim() || undefined

/** Yoast's and Rank Math's titles and descriptions, unless they're templates such as `%%title%%`. */
function seoOf(meta: Record<string, string[]>): SeoMeta | undefined {
  const literal = (value: string | undefined) =>
    value && !/%%|%[a-z_]+%/i.test(value) ? line(value) || undefined : undefined
  const title = literal(first(meta, '_yoast_wpseo_title') ?? first(meta, 'rank_math_title'))
  const description = literal(
    first(meta, '_yoast_wpseo_metadesc') ?? first(meta, 'rank_math_description'),
  )
  const noIndex =
    first(meta, '_yoast_wpseo_meta-robots-noindex') === '1' ||
    (first(meta, 'rank_math_robots') ?? '').includes('"noindex"')
  const seo: SeoMeta = {
    ...(title ? { title: cut(title, 200) } : {}),
    ...(description ? { description: cut(description, 500) } : {}),
    ...(noIndex ? { noIndex: true } : {}),
  }
  if (Object.keys(seo).length === 0) return undefined
  const parsed = seoMetaSchema.safeParse(seo)
  return parsed.success ? parsed.data : undefined
}

interface MediaRef {
  id: string
  url: string
  mimeType: string
  alt: string
  caption: string
}

const mediaRef = (row: Media): MediaRef => ({
  id: row.id,
  url: row.url,
  mimeType: row.mimeType,
  alt: row.altText ?? '',
  caption: row.caption ?? '',
})

const isImage = (ref: MediaRef | undefined): ref is MediaRef =>
  ref !== undefined && mediaKindOf(ref.mimeType) === 'image'

/** Photon, a hosted image service, serves a site's uploads from these hosts. */
const PHOTON_HOST = /^i[0-3]\.wp\.com$/

interface PostRef {
  id: string
  type: string
  slug: string
  title: string
}

interface TermRef {
  id: string
  /** The taxonomy's slug here, such as `tag` for the old site's `post_tag`. */
  taxonomy: string
  slug: string
  name: string
}

interface MenuEntry {
  wpId: number
  menuSlug: string | null
  title: string
  order: number
  parentWpId: number | null
  kind: string
  object: string
  objectId: number | null
  url: string
  newTab: boolean
  status: string
}

function menuEntryOf(item: WxrItem): MenuEntry | null {
  if (item.id === null) return null
  const objectId = Number.parseInt(first(item.meta, '_menu_item_object_id') ?? '', 10)
  const parentWpId = Number.parseInt(first(item.meta, '_menu_item_menu_item_parent') ?? '', 10)
  return {
    wpId: item.id,
    menuSlug: item.terms.find((term) => term.taxonomy === 'nav_menu')?.slug ?? null,
    title: line(item.title),
    order: item.menuOrder,
    parentWpId: parentWpId > 0 ? parentWpId : null,
    kind: first(item.meta, '_menu_item_type') ?? 'custom',
    object: first(item.meta, '_menu_item_object') ?? '',
    objectId: objectId > 0 ? objectId : null,
    url: first(item.meta, '_menu_item_url') ?? '',
    newTab: first(item.meta, '_menu_item_target') === '_blank',
    status: item.status,
  }
}

class WxrImport {
  readonly report: ImportReport
  private readonly queries: CommonQueries
  private readonly role: Role
  private readonly now: () => Date
  private site: WxrSite | null = null
  private wroteAnything = false

  private readonly usersByLogin = new Map<string, string>()
  private readonly usersByWpId = new Map<number, string>()
  private readonly taxonomies = new Map<string, Taxonomy | null>()
  /** Taxonomies this import made, which it may still shape, such as making one nested. */
  private readonly createdTaxonomies = new Set<string>()
  private readonly termsByKey = new Map<string, TermRef>()
  private readonly termsByWpId = new Map<number, TermRef>()
  /** Terms whose parent hasn't come yet, by the parent's key. */
  private readonly termsAwaitingParent = new Map<string, WxrTerm[]>()
  private readonly menuNames = new Map<string, string>()
  private readonly postsByWpId = new Map<number, PostRef>()
  private readonly postsByLink = new Map<string, string>()
  /** Posts whose parent hasn't come yet, by the parent's old id. */
  private readonly postsAwaitingParent = new Map<number, WxrItem[]>()
  private readonly menuEntries: MenuEntry[] = []
  private readonly notedOnce = new Set<string>()

  /** Null when files aren't being fetched; known files are still used. */
  private fetcher: MediaFetcher | null = null
  private mediaSkipReason: string | null = null
  private siteBase: string | null = null
  private readonly ownHosts = new Set<string>()
  private readonly mediaByWpId = new Map<number, MediaRef>()
  private readonly mediaByKey = new Map<string, MediaRef>()
  /** The same, by the address of the original, so a resized copy's address finds it too. */
  private readonly mediaByLooseKey = new Map<string, MediaRef>()
  /** Attachments by the post they were uploaded to, for galleries that don't name their images. */
  private readonly attachmentsByParent = new Map<number, { wpId: number; order: number }[]>()
  /** Addresses that failed once, so a file used by many posts is only tried once. */
  private readonly failedDownloads = new Set<string>()
  /** Each term's address on the old site, below its taxonomy's, such as `travel/ferries`. */
  private readonly wpTermPaths = new Map<string, string>()
  /** Redirects already written in this run. */
  private readonly redirectsMade = new Set<string>()

  constructor(
    private readonly runtime: Runtime,
    private readonly options: WxrImportOptions,
    /** The person importing, as plugins' upload filters and post saves see them. */
    private readonly actor: Actor,
  ) {
    this.queries = commonQueries(runtime.handle)
    this.role = options.role ?? 'author'
    this.now = options.now ?? (() => new Date())
    this.report = {
      source: options.source ?? '',
      users: tally(),
      terms: tally(),
      posts: tally(),
      comments: tally(),
      menus: tally(),
      media: tally(),
      redirects: 0,
      settings: [],
      skipped: {},
      notes: [],
      moreNotes: 0,
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Bookkeeping
  // -----------------------------------------------------------------------------------------------

  private note(subject: string | null, link: string | null, message: string): void {
    if (this.report.notes.length >= MAX_NOTES) {
      this.report.moreNotes += 1
      return
    }
    this.report.notes.push({ subject, link, message })
  }

  /** A note about the import as a whole, given once however often it comes up. */
  private noteOnce(message: string): void {
    if (this.notedOnce.has(message)) return
    this.notedOnce.add(message)
    this.note(null, null, message)
  }

  private skip(reason: string, group?: ImportTally): void {
    this.report.skipped[reason] = (this.report.skipped[reason] ?? 0) + 1
    if (group) group.skipped += 1
  }

  private get source(): string {
    if (!this.report.source) throw new WxrImportError('The export has no site details.')
    return this.report.source
  }

  private async recorded(kind: ImportKind, sourceId: string): Promise<string | null> {
    const { db, schema } = this.queries
    const [row] = await db
      .select({ targetId: schema.importRecords.targetId })
      .from(schema.importRecords)
      .where(
        and(
          eq(schema.importRecords.source, this.source),
          eq(schema.importRecords.kind, kind),
          eq(schema.importRecords.sourceId, sourceId),
        ),
      )
    return row?.targetId ?? null
  }

  private async recordedMany(kind: ImportKind, sourceIds: readonly string[]) {
    const { db, schema } = this.queries
    const rows = await inSlices([...sourceIds], (slice) =>
      db
        .select({
          sourceId: schema.importRecords.sourceId,
          targetId: schema.importRecords.targetId,
        })
        .from(schema.importRecords)
        .where(
          and(
            eq(schema.importRecords.source, this.source),
            eq(schema.importRecords.kind, kind),
            inArray(schema.importRecords.sourceId, slice),
          ),
        ),
    )
    return new Map(rows.map((row) => [row.sourceId, row.targetId]))
  }

  /** Remembers an item. Replaces an earlier record whose row has since been deleted. */
  private record(
    db: CommonDatabase,
    kind: ImportKind,
    sourceId: string,
    targetId: string,
    sourceUrl: string | null = null,
  ) {
    const { schema } = this.queries
    return db
      .insert(schema.importRecords)
      .values({ source: this.source, kind, sourceId, targetId, sourceUrl })
      .onConflictDoUpdate({
        target: [
          schema.importRecords.source,
          schema.importRecords.kind,
          schema.importRecords.sourceId,
        ],
        set: { targetId, sourceUrl },
      })
  }

  private async write(build: (db: CommonDatabase) => readonly PromiseLike<unknown>[]) {
    await atomicWrite(this.runtime.handle, build)
    this.wroteAnything = true
  }

  // -----------------------------------------------------------------------------------------------
  // The run
  // -----------------------------------------------------------------------------------------------

  async run(source: ImportSource): Promise<ImportReport> {
    const open = () => (typeof source === 'string' ? source : source())
    try {
      // People and files first, so posts can point at both whatever the file's order.
      for await (const record of readWxr(open())) {
        if (record.kind === 'site') await this.importSite(record.site)
        else if (record.kind === 'author') await this.importAuthor(record.author)
        else if (record.kind === 'item' && record.item.type === 'attachment') {
          await this.importAttachment(record.item)
        } else continue
        this.options.onProgress?.(this.report)
      }
      for await (const record of readWxr(open())) {
        if (record.kind === 'term') {
          await this.importTerm(record.term)
        } else if (record.kind === 'item' && record.item.type !== 'attachment') {
          await this.settleTerms()
          await this.importItem(record.item)
        } else continue
        this.options.onProgress?.(this.report)
      }
      await this.settleTerms()
      await this.settlePosts()
      await this.importMenus()
      this.options.onProgress?.(this.report)
      return this.report
    } finally {
      // One move of the site-wide tag clears every cached page, including those cached while this ran.
      if (this.wroteAnything) await invalidate(this.runtime.handle, [cacheTags.site])
    }
  }

  // -----------------------------------------------------------------------------------------------
  // The site
  // -----------------------------------------------------------------------------------------------

  /** The title, tagline and language, where the site here still has the defaults. */
  private async importSite(site: WxrSite): Promise<void> {
    this.site = site
    if (!this.report.source) {
      // A network's sites share its base address, so each is named by its own.
      const address = site.baseBlogUrl || site.baseSiteUrl || site.link
      if (!address) {
        throw new WxrImportError(
          'The export doesn’t say which site it came from, so a second run couldn’t tell what it already imported.',
        )
      }
      this.report.source = `wxr:${address.replace(/\/+$/, '')}`
    }
    this.setUpMedia(site)

    const { db, schema } = this.queries
    const [row] = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, 'site.general'))
    const parsed = settingsSchemas['site.general'].safeParse(row?.value)
    const current: SettingsValue<'site.general'> = parsed.success
      ? parsed.data
      : settingsDefaults['site.general']
    const defaults = settingsDefaults['site.general']
    const changes: Partial<SettingsValue<'site.general'>> = {}

    const title = cut(line(site.title), 200)
    if (title && current.title === defaults.title) changes.title = title
    const tagline = cut(line(site.description), 500)
    if (tagline && !STOCK_TAGLINE.test(tagline) && current.tagline === defaults.tagline) {
      changes.tagline = tagline
    }
    const locale = site.language.trim()
    if (localeSchema.safeParse(locale).success && current.locale === defaults.locale) {
      const language = locale.split('-')[0]?.toLowerCase() ?? ''
      if (locale.toLowerCase() !== defaults.locale) changes.locale = locale
      const direction = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'
      if (direction !== current.direction) changes.direction = direction
    }
    const keys = Object.keys(changes)
    if (keys.length === 0) return

    const value = settingsSchemas['site.general'].parse({ ...current, ...changes })
    const autoload = (autoloadSettingsKeys as readonly string[]).includes('site.general')
    await db
      .insert(schema.settings)
      .values({ key: 'site.general', value, autoload })
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value, autoload, updatedAt: this.now() },
      })
    this.wroteAnything = true
    this.report.settings.push(...keys)
  }

  // -----------------------------------------------------------------------------------------------
  // Old addresses
  // -----------------------------------------------------------------------------------------------

  /** One of the old site's addresses, such as `?p=21`, under the folder it lived in, if any. */
  private oldUrl(relative: string): URL | null {
    if (!this.siteBase) return null
    const base = this.siteBase.endsWith('/') ? this.siteBase : `${this.siteBase}/`
    return URL.canParse(relative, base) ? new URL(relative, base) : null
  }

  /**
   * Makes the old site's addresses lead to `target`. Addresses on other sites aren't the old site's to
   * redirect, and an address something already leads from keeps leading where it did.
   */
  private async addRedirects(
    addresses: readonly (string | URL | null | undefined)[],
    target: { kind: 'post' | 'term' | 'author' | 'media'; id: string },
    keys: readonly string[] = [],
  ): Promise<void> {
    const all = [...keys]
    for (const address of addresses) {
      if (!address) continue
      if (typeof address === 'string' && !URL.canParse(address)) continue
      const url = typeof address === 'string' ? new URL(address) : address
      if (!this.ownHosts.has(url.host.toLowerCase().replace(/^www\./, ''))) continue
      all.push(...redirectKeysOf(url))
    }
    const rows = redirectRows(all, target, this.source).filter(
      (row) => row.path !== '/' && !this.redirectsMade.has(row.path),
    )
    if (rows.length === 0) return
    const { schema } = this.queries
    const results = await atomicWrite(this.runtime.handle, (tx) =>
      rows.map((row) =>
        tx
          .insert(schema.redirects)
          .values(row)
          // This import's own redirect follows its target when it was imported again, after the
          // first copy was deleted. One made some other way is left alone.
          .onConflictDoUpdate({
            target: schema.redirects.path,
            set: { targetKind: row.targetKind, targetId: row.targetId },
            setWhere: sql`${schema.redirects.source} = ${this.source} and (${schema.redirects.targetKind} <> ${row.targetKind} or ${schema.redirects.targetId} <> ${row.targetId})`,
          })
          .returning({ path: schema.redirects.path }),
      ),
    )
    for (const row of rows) this.redirectsMade.add(row.path)
    this.wroteAnything = true
    this.report.redirects += results.reduce<number>(
      (count, inserted) => count + (inserted as unknown[]).length,
      0,
    )
  }

  /** A post's permalink, and the `?p=` address every old post also answers to. */
  private postRedirects(item: WxrItem, postId: string): Promise<void> {
    const id = item.id as number
    return this.addRedirects(
      [
        item.link,
        item.guid,
        this.oldUrl(`?p=${id}`),
        item.type === 'page' ? this.oldUrl(`?page_id=${id}`) : null,
      ],
      { kind: 'post', id: postId },
    )
  }

  /**
   * A term's archive as the old site addressed it by default: `/category/travel/ferries/`, `/tag/boats/`
   * or `/genre/jazz/`, and its query forms, such as `?cat=3`.
   */
  private termRedirects(term: WxrTerm, key: string, termId: string): Promise<void> {
    const path = this.wpTermPaths.get(key) ?? term.slug
    const base = this.oldUrl('')?.pathname ?? '/'
    switch (term.taxonomy) {
      case 'category':
        return this.addRedirects(
          [
            this.oldUrl(`category/${path}/`),
            term.id === null ? null : this.oldUrl(`?cat=${term.id}`),
            this.oldUrl(`?category_name=${term.slug}`),
          ],
          { kind: 'term', id: termId },
        )
      case 'post_tag':
        return this.addRedirects(
          [this.oldUrl(`tag/${term.slug}/`), this.oldUrl(`?tag=${term.slug}`)],
          { kind: 'term', id: termId },
        )
      default:
        return this.addRedirects(
          [this.oldUrl(`${encodeURIComponent(term.taxonomy)}/${path}/`)],
          { kind: 'term', id: termId },
          [redirectKey(base, { key: term.taxonomy, value: decodeSafely(term.slug) })],
        )
    }
  }

  /** `/author/jo/` and `?author=2`. The old site makes the address's name from the login. */
  private authorRedirects(author: WxrAuthor, userId: string): Promise<void> {
    const nicename = author.login
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
    return this.addRedirects(
      [
        nicename ? this.oldUrl(`author/${encodeURIComponent(nicename)}/`) : null,
        nicename ? this.oldUrl(`?author_name=${encodeURIComponent(nicename)}`) : null,
        author.id === null ? null : this.oldUrl(`?author=${author.id}`),
      ],
      { kind: 'author', id: userId },
    )
  }

  // -----------------------------------------------------------------------------------------------
  // Files
  // -----------------------------------------------------------------------------------------------

  private setUpMedia(site: WxrSite): void {
    this.siteBase = site.baseBlogUrl || site.baseSiteUrl || site.link || null
    const hosts = new Set<string>()
    for (const address of [site.baseBlogUrl, site.baseSiteUrl, site.link]) {
      if (!URL.canParse(address)) continue
      const bare = new URL(address).host.toLowerCase().replace(/^www\./, '')
      this.ownHosts.add(bare)
      hosts.add(bare)
      hosts.add(`www.${bare}`)
    }
    if (this.options.includeMedia === false) {
      this.mediaSkipReason = SKIP.mediaOff
    } else if (!this.runtime.media.storage) {
      this.mediaSkipReason = SKIP.noStorage
    } else {
      const make =
        this.options.mediaFetcher ??
        ((ownHosts: readonly string[]) =>
          createMediaDownloader({ maxBytes: this.runtime.config.media.maxUploadBytes, ownHosts }))
      this.fetcher = make([...hosts])
    }
  }

  /**
   * How a file is known. One of the old site's uploads goes by its path under the uploads folder, so
   * `http://`, `https://`, `www.` and the Photon image service all find it; anything else goes by
   * its address. `fetchable` is set for the old site's uploads, which may be fetched.
   */
  private keysOf(
    address: string,
  ): { exact: string; loose: string; fetchable: string | null } | null {
    const trimmed = address.trim()
    const base = this.siteBase ?? undefined
    if (!trimmed || !URL.canParse(trimmed, base)) return null
    const url = new URL(trimmed, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    let path = url.pathname
    try {
      path = decodeURIComponent(path)
    } catch {
      // A stray % is kept as it is.
    }
    const host = url.host.toLowerCase().replace(/^www\./, '')
    let own = this.ownHosts.has(host)
    if (!own && PHOTON_HOST.test(url.hostname)) {
      const served = path
        .split('/')[1]
        ?.toLowerCase()
        .replace(/^www\./, '')
      own = served !== undefined && this.ownHosts.has(served)
    }
    const at = path.lastIndexOf('/uploads/')
    if (own && at >= 0 && at + '/uploads/'.length < path.length) {
      const relative = path.slice(at + '/uploads/'.length)
      return {
        exact: `uploads:${relative}`,
        loose: `uploads:${withoutSizeSuffix(relative)}`,
        fetchable: url.href,
      }
    }
    return { exact: `${host}${path}`, loose: `${host}${withoutSizeSuffix(path)}`, fetchable: null }
  }

  private rememberMedia(ref: MediaRef, addresses: readonly string[], wpId: number | null): void {
    if (wpId !== null) this.mediaByWpId.set(wpId, ref)
    for (const address of addresses) {
      const keys = this.keysOf(address)
      if (!keys) continue
      this.mediaByKey.set(keys.exact, ref)
      if (!this.mediaByLooseKey.has(keys.loose)) this.mediaByLooseKey.set(keys.loose, ref)
    }
  }

  private async recordedMedia(sourceId: string): Promise<Media | null> {
    const id = await this.recorded('media', sourceId)
    if (!id) return null
    const { db, schema } = this.queries
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, id))
    return row ?? null
  }

  /** Fetches and stores one file, or says why it couldn't. */
  private async fetchAndStore(
    address: string,
    fields: {
      altText: string | null
      caption: string | null
      uploadedBy: string
      createdAt?: Date
    },
  ): Promise<{ row: Media; reused: boolean } | string> {
    if (!this.fetcher) return 'files aren’t being brought in.'
    try {
      const file = await this.fetcher(address)
      return await storeMedia(
        { runtime: this.runtime, actor: this.actor },
        { bytes: file.bytes, filename: file.filename, ...fields },
        { announce: false, reuseIdentical: true },
      )
    } catch (error) {
      if (error instanceof MediaFetchError) return error.message
      if (error instanceof ApiError) return MEDIA_REFUSALS[error.code] ?? error.message
      throw error
    }
  }

  /** One file from the media library, as the old site listed it. */
  private async importAttachment(item: WxrItem): Promise<void> {
    const { media } = this.report
    if (item.id === null) return this.skip(SKIP.noId, media)
    if (item.parentId !== null) {
      const siblings = this.attachmentsByParent.get(item.parentId) ?? []
      siblings.push({ wpId: item.id, order: item.menuOrder })
      this.attachmentsByParent.set(item.parentId, siblings)
    }
    const address = item.attachmentUrl ?? (/^https?:\/\//i.test(item.guid) ? item.guid : '')
    const attached = first(item.meta, '_wp_attached_file')
    const addresses = [address]
    if (attached && this.siteBase) {
      addresses.push(`${this.siteBase.replace(/\/+$/, '')}/wp-content/uploads/${attached}`)
    }

    const pages = [item.link, item.guid, this.oldUrl(`?attachment_id=${item.id}`), ...addresses]
    const known = await this.recordedMedia(String(item.id))
    if (known) {
      this.rememberMedia(mediaRef(known), addresses, item.id)
      media.existing += 1
      await this.addRedirects(pages, { kind: 'media', id: known.id })
      return
    }
    const subject = line(item.title) || filenameFromUrl(address)
    if (!address) {
      this.note(
        subject,
        item.link || null,
        'Not brought in: the export has no address for its file.',
      )
      return this.skip(SKIP.mediaFailed, media)
    }
    if (!this.fetcher) return this.skip(this.mediaSkipReason ?? SKIP.mediaOff, media)

    const created = item.dateGmt ?? wxrDate(item.date)
    const result = await this.fetchAndStore(address, {
      altText: cut(line(first(item.meta, '_wp_attachment_image_alt') ?? ''), 1000) || null,
      caption: cut(plainText(item.excerpt), 1000) || null,
      uploadedBy: this.usersByLogin.get(item.creator) ?? this.options.fallbackAuthorId,
      ...(created ? { createdAt: created } : {}),
    })
    if (typeof result === 'string') {
      const exact = this.keysOf(address)?.exact
      if (exact) this.failedDownloads.add(exact)
      this.note(subject, address, `Not brought in: ${result}`)
      return this.skip(SKIP.mediaFailed, media)
    }
    await this.write((tx) => [this.record(tx, 'media', String(item.id), result.row.id, address)])
    this.rememberMedia(mediaRef(result.row), addresses, item.id)
    if (result.reused) media.existing += 1
    else media.imported += 1
    await this.addRedirects(pages, { kind: 'media', id: result.row.id })
  }

  /**
   * The library's copy of a file content uses: by the old site's attachment id, then by address, which
   * finds an image from any of its resized copies. One of the old site's uploads the export didn't list,
   * as in an export of posts alone, is fetched now.
   */
  private async mediaFor(address: string, attachmentId: number | null): Promise<MediaRef | null> {
    if (attachmentId !== null) {
      const ref = this.mediaByWpId.get(attachmentId)
      if (ref) return ref
    }
    const keys = this.keysOf(address)
    if (!keys) return null
    const known = this.mediaByKey.get(keys.exact) ?? this.mediaByLooseKey.get(keys.loose)
    if (known) return known
    if (!keys.fetchable || !this.fetcher || this.failedDownloads.has(keys.exact)) return null

    const { media } = this.report
    const sourceId = `url:${keys.exact}`
    const recorded = await this.recordedMedia(sourceId)
    if (recorded) {
      const ref = mediaRef(recorded)
      this.rememberMedia(ref, [address], null)
      media.existing += 1
      return ref
    }
    const fetchable = keys.fetchable
    const result = await this.fetchAndStore(fetchable, {
      altText: null,
      caption: null,
      uploadedBy: this.options.fallbackAuthorId,
    })
    if (typeof result === 'string') {
      this.failedDownloads.add(keys.exact)
      this.note(filenameFromUrl(fetchable), fetchable, `Not brought in: ${result}`)
      this.skip(SKIP.mediaFailed, media)
      return null
    }
    await this.write((tx) => [this.record(tx, 'media', sourceId, result.row.id, fetchable)])
    const ref = mediaRef(result.row)
    this.rememberMedia(ref, [address], null)
    if (result.reused) media.existing += 1
    else media.imported += 1
    await this.addRedirects([fetchable], { kind: 'media', id: ref.id })
    return ref
  }

  /**
   * Points images and links to files at the library's copies, in place. `listed` is what the converter
   * found, in order, with the attachment ids the old site marked images with. Links to the old site's pages
   * are left alone, for the old addresses to redirect.
   */
  private async useLibrary(
    doc: AstDoc,
    listed: readonly { src: string; attachmentId: number | null }[] = [],
  ): Promise<{ changed: boolean; leftBehind: boolean }> {
    const queue = [...listed]
    let changed = false
    let leftBehind = false
    const visit = async (nodes: readonly AstNode[] | undefined): Promise<void> => {
      for (const node of nodes ?? []) {
        const attrs = node.attrs
        const src = attrs?.['src']
        if (node.type === 'image' && attrs && typeof src === 'string' && !attrs['mediaId']) {
          const at = queue.findIndex((entry) => entry.src === src)
          const attachmentId = at >= 0 ? (queue.splice(at, 1)[0]?.attachmentId ?? null) : null
          const ref = await this.mediaFor(src, attachmentId)
          if (ref && isImage(ref)) {
            const alt = typeof attrs['alt'] === 'string' && attrs['alt'] ? attrs['alt'] : ref.alt
            node.attrs = { ...attrs, src: ref.url, mediaId: ref.id, alt }
            changed = true
          } else if (this.keysOf(src)?.fetchable) {
            leftBehind = true
          } else if (/^https?:\/\//i.test(src)) {
            this.noteOnce('Images from other sites still load from those sites.')
          }
        }
        for (const mark of node.marks ?? []) {
          const href = mark.attrs?.['href']
          if (mark.type !== 'link' || typeof href !== 'string') continue
          if (!this.keysOf(href)?.fetchable) continue
          const ref = await this.mediaFor(href, null)
          if (ref) {
            mark.attrs = { ...mark.attrs, href: ref.url }
            changed = true
          } else {
            leftBehind = true
          }
        }
        await visit(node.content)
      }
    }
    await visit(doc.content)
    return { changed, leftBehind }
  }

  /** What `_thumbnail_id` names, when it came across and is an image. */
  private featuredImageOf(item: WxrItem): { id: string | null; missing: boolean } {
    const wpId = Number(first(item.meta, '_thumbnail_id'))
    if (!Number.isSafeInteger(wpId) || wpId <= 0) return { id: null, missing: false }
    const ref = this.mediaByWpId.get(wpId)
    return isImage(ref) ? { id: ref.id, missing: false } : { id: null, missing: true }
  }

  /** A `[gallery]`'s images: those it names, or else those uploaded to the post, in the old site's order. */
  private galleryFor(item: WxrItem) {
    return (ids: readonly number[] | null): GalleryImage[] => {
      const wanted =
        ids ??
        [...(this.attachmentsByParent.get(item.id ?? -1) ?? [])]
          .sort((a, b) => a.order - b.order || a.wpId - b.wpId)
          .map((entry) => entry.wpId)
      return wanted.flatMap((wpId) => {
        const ref = this.mediaByWpId.get(wpId)
        return isImage(ref)
          ? [{ src: ref.url, alt: ref.alt, caption: ref.caption, attachmentId: wpId }]
          : []
      })
    }
  }

  /**
   * A post imported before its files came across: its images and links to files are pointed at the
   * library, and it gets its featured image if it has none, as a new revision. Nothing else changes.
   */
  private async refreshMedia(
    postId: string,
    item: WxrItem,
    subject: string | null,
    link: string | null,
  ): Promise<void> {
    if (!this.fetcher && this.mediaByWpId.size === 0 && this.mediaByKey.size === 0) return
    const { db, schema } = this.queries
    const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, postId))
    if (!post) return
    const doc = structuredClone(post.contentAst)
    const { changed } = await this.useLibrary(doc)
    const featured = post.featuredImageId ?? this.featuredImageOf(item).id
    if (!changed && featured === post.featuredImageId) return
    try {
      await updatePost(
        { runtime: this.runtime, actor: this.actor },
        post.id,
        {
          version: post.version,
          ...(changed ? { contentAst: doc } : {}),
          ...(featured !== post.featuredImageId ? { featuredImageId: featured } : {}),
        },
        MEDIA_REVISION_MESSAGE,
      )
      this.wroteAnything = true
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      this.note(subject, link, `Its images couldn’t be pointed at the library: ${error.message}`)
    }
  }

  // -----------------------------------------------------------------------------------------------
  // People
  // -----------------------------------------------------------------------------------------------

  /**
   * Someone with the same email here is the same person, and keeps their account as it is. Everyone
   * else gets an account without a password, so nobody can sign in as them until an admin sets one.
   */
  private async importAuthor(author: WxrAuthor): Promise<void> {
    const login = author.login.trim()
    if (!login) return this.skip(SKIP.noLogin, this.report.users)
    const remember = async (id: string) => {
      this.usersByLogin.set(login, id)
      if (author.id !== null) this.usersByWpId.set(author.id, id)
      await this.authorRedirects(author, id)
    }

    const { db, schema } = this.queries
    const recordedId = await this.recorded('user', login)
    if (recordedId) {
      const [user] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, recordedId))
      if (user) {
        await remember(user.id)
        this.report.users.existing += 1
        return
      }
    }

    const name =
      cut(line(author.displayName), 100) ||
      cut(`${line(author.firstName)} ${line(author.lastName)}`.trim(), 100) ||
      cut(login, 100)
    const given = author.email.trim().toLowerCase()
    let email = emailSchema.safeParse(given).success ? given : ''
    if (!email) {
      const local = slugify(login).replace(/[^a-z0-9-]/g, '') || 'person'
      email = `${local}-${author.id ?? newId().toLowerCase()}@imported.invalid`
      this.note(
        name,
        null,
        `Had no usable email address, so the account uses ${email}. Change it in Users before they sign in.`,
      )
    }

    const [existing] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
    if (existing) {
      await this.write((tx) => [this.record(tx, 'user', login, existing.id)])
      await remember(existing.id)
      this.report.users.existing += 1
      return
    }

    const id = newId()
    try {
      await this.write((tx) => [
        // Vouched for by whoever exported the site, so it counts as confirmed.
        tx.insert(schema.users).values({ id, name, email, role: this.role, emailVerified: true }),
        this.record(tx, 'user', login, id),
      ])
    } catch (error) {
      // Someone signed up with this address while the import ran.
      if (constraintViolation(error)?.kind !== 'unique') throw error
      const [taken] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
      if (!taken) throw error
      await this.write((tx) => [this.record(tx, 'user', login, taken.id)])
      await remember(taken.id)
      this.report.users.existing += 1
      return
    }
    await remember(id)
    this.report.users.imported += 1
    this.noteOnce(
      'People brought in from the export have no password, so they can’t sign in yet. Set one for each in Users.',
    )
  }

  // -----------------------------------------------------------------------------------------------
  // Taxonomies and terms
  // -----------------------------------------------------------------------------------------------

  /**
   * The taxonomy here for one of the old site's. Categories and tags exist already; another is set up when
   * it first appears, unless its name can't be used or the site already uses that address.
   */
  private async taxonomyFor(sourceTaxonomy: string): Promise<Taxonomy | null> {
    const slug = sourceTaxonomy === 'post_tag' ? 'tag' : sourceTaxonomy
    const cached = this.taxonomies.get(slug)
    if (cached !== undefined) return cached

    const { db, schema } = this.queries
    const find = async () =>
      (await db.select().from(schema.taxonomies).where(eq(schema.taxonomies.slug, slug)))[0]
    let taxonomy = await find()
    if (!taxonomy) {
      const usable = identifierSchema.safeParse(slug).success
      const clash =
        usable &&
        (isReservedFirstSegment(slug) ||
          this.runtime.content.getPostType(slug) !== undefined ||
          (await this.topLevelPage(slug)))
      if (!usable || clash) {
        this.taxonomies.set(slug, null)
        this.note(
          null,
          null,
          usable
            ? `The taxonomy “${slug}” wasn’t set up, because the site already uses /${slug} for something else.`
            : `The taxonomy “${sourceTaxonomy}” wasn’t set up, because its name can’t be used in addresses here.`,
        )
        return null
      }
      const name = slug.replace(/[-_]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
      await db
        .insert(schema.taxonomies)
        .values({ slug, name, hierarchical: false, postTypes: ['post'] })
        .onConflictDoNothing()
      this.wroteAnything = true
      taxonomy = await find()
      if (!taxonomy) throw new Error(`The taxonomy ${slug} was not saved`)
      this.createdTaxonomies.add(slug)
      this.note(
        null,
        null,
        `Set up the taxonomy “${slug}” for the old site’s terms of that name. Check its name and which content uses it in Taxonomies.`,
      )
    }
    this.taxonomies.set(slug, taxonomy)
    return taxonomy
  }

  private async topLevelPage(slug: string): Promise<boolean> {
    const { db, schema } = this.queries
    const [page] = await db
      .select({ id: schema.posts.id })
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.type, 'page'),
          eq(schema.posts.slug, slug),
          isNull(schema.posts.parentId),
        ),
      )
      .limit(1)
    return page !== undefined
  }

  /** Lets a taxonomy hold one more post type, which the old site let it hold. */
  private async allowPostType(taxonomy: Taxonomy, postType: string): Promise<Taxonomy> {
    if (taxonomy.postTypes.includes(postType)) return taxonomy
    const { db, schema } = this.queries
    const postTypes = [...taxonomy.postTypes, postType]
    await db
      .update(schema.taxonomies)
      .set({ postTypes })
      .where(eq(schema.taxonomies.id, taxonomy.id))
    this.wroteAnything = true
    const updated = { ...taxonomy, postTypes }
    this.taxonomies.set(taxonomy.slug, updated)
    this.note(
      null,
      null,
      `The taxonomy “${taxonomy.slug}” now applies to ${postType} items as well, as it did on the old site.`,
    )
    return updated
  }

  private async makeHierarchical(taxonomy: Taxonomy): Promise<Taxonomy> {
    const { db, schema } = this.queries
    await db
      .update(schema.taxonomies)
      .set({ hierarchical: true })
      .where(eq(schema.taxonomies.id, taxonomy.id))
    this.wroteAnything = true
    const updated = { ...taxonomy, hierarchical: true }
    this.taxonomies.set(taxonomy.slug, updated)
    return updated
  }

  /**
   * One term. A term whose parent hasn't come yet waits for it. Terms named only on a post, as in an
   * export of just some posts, are made from what the post says, with no parent.
   */
  private async importTerm(term: WxrTerm, settling = false): Promise<TermRef | null> {
    if (term.taxonomy === 'nav_menu') {
      const slug = term.slug.trim()
      if (slug) this.menuNames.set(slug, line(term.name) || slug)
      return null
    }
    if (term.taxonomy === 'post_format') {
      this.skip(SKIP.postFormats, this.report.terms)
      return null
    }
    if (INTERNAL_TAXONOMIES.has(term.taxonomy)) {
      this.skip(SKIP.internals, this.report.terms)
      return null
    }
    let taxonomy = await this.taxonomyFor(term.taxonomy)
    if (!taxonomy) {
      this.skip(SKIP.taxonomy(term.taxonomy), this.report.terms)
      return null
    }

    const name = cut(line(term.name), MAX_TERM_NAME_LENGTH)
    const slug = wxrSlug(term.slug) || slugify(name)
    if (!slug) {
      this.skip(SKIP.noTermName, this.report.terms)
      return null
    }
    const key = `${term.taxonomy}:${slug}`
    const known = this.termsByKey.get(key)
    if (known) return known

    let parent: TermRef | null = null
    const parentKey = term.parentSlug ? `${term.taxonomy}:${wxrSlug(term.parentSlug)}` : null
    if (term.parentSlug && parentKey) {
      parent = this.termsByKey.get(parentKey) ?? null
      if (!parent && !settling) {
        const waiting = this.termsAwaitingParent.get(parentKey) ?? []
        waiting.push(term)
        this.termsAwaitingParent.set(parentKey, waiting)
        return null
      }
      if (!parent) {
        this.note(
          name || slug,
          null,
          `Its parent “${term.parentSlug}” isn’t in the export, so it’s at the top level.`,
        )
      }
    }
    if (parent && !taxonomy.hierarchical) {
      if (this.createdTaxonomies.has(taxonomy.slug)) {
        taxonomy = await this.makeHierarchical(taxonomy)
      } else {
        this.note(
          name || slug,
          null,
          `“${taxonomy.slug}” isn’t nested here, so it’s no longer under “${parent.name}”.`,
        )
        parent = null
      }
    }

    const ref = await this.saveTerm(term, taxonomy, { key, slug, name: name || slug, parent })
    this.termsByKey.set(key, ref)
    if (term.id !== null) this.termsByWpId.set(term.id, ref)
    const parentPath = parent && parentKey ? this.wpTermPaths.get(parentKey) : undefined
    this.wpTermPaths.set(key, parentPath ? `${parentPath}/${term.slug}` : term.slug)
    await this.termRedirects(term, key, ref.id)

    const children = this.termsAwaitingParent.get(key)
    if (children) {
      this.termsAwaitingParent.delete(key)
      for (const child of children) await this.importTerm(child, settling)
    }
    return ref
  }

  private async saveTerm(
    term: WxrTerm,
    taxonomy: Taxonomy,
    fields: { key: string; slug: string; name: string; parent: TermRef | null },
  ): Promise<TermRef> {
    const { db, schema } = this.queries
    const { key, slug, name, parent } = fields
    const ref = (id: string, refName: string): TermRef => ({
      id,
      taxonomy: taxonomy.slug,
      slug,
      name: refName,
    })

    const recordedId = await this.recorded('term', key)
    if (recordedId) {
      const [row] = await db
        .select({ id: schema.terms.id, name: schema.terms.name })
        .from(schema.terms)
        .where(eq(schema.terms.id, recordedId))
      if (row) {
        this.report.terms.existing += 1
        return ref(row.id, row.name)
      }
    }

    const findBySlug = async () =>
      (
        await db
          .select({ id: schema.terms.id, name: schema.terms.name })
          .from(schema.terms)
          .where(and(eq(schema.terms.taxonomyId, taxonomy.id), eq(schema.terms.slug, slug)))
      )[0]
    const existing = await findBySlug()
    if (existing) {
      await this.write((tx) => [this.record(tx, 'term', key, existing.id)])
      this.report.terms.existing += 1
      return ref(existing.id, existing.name)
    }

    const id = newId()
    const description = plainText(term.description) || null
    try {
      await this.write((tx) => [
        tx.insert(schema.terms).values({
          id,
          taxonomyId: taxonomy.id,
          parentId: parent?.id ?? null,
          slug,
          name,
          description: description ? cut(description, 5000) : null,
        }),
        this.record(tx, 'term', key, id),
      ])
    } catch (error) {
      if (constraintViolation(error)?.kind !== 'unique') throw error
      const taken = await findBySlug()
      if (!taken) throw error
      await this.write((tx) => [this.record(tx, 'term', key, taken.id)])
      this.report.terms.existing += 1
      return ref(taken.id, taken.name)
    }
    this.report.terms.imported += 1
    return ref(id, name)
  }

  /** Terms still waiting once the term list is over go in at the top level. */
  private async settleTerms(): Promise<void> {
    while (this.termsAwaitingParent.size > 0) {
      const [parentKey, waiting] = this.termsAwaitingParent.entries().next().value as [
        string,
        WxrTerm[],
      ]
      this.termsAwaitingParent.delete(parentKey)
      for (const term of waiting) await this.importTerm(term, true)
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Posts
  // -----------------------------------------------------------------------------------------------

  private async importItem(item: WxrItem): Promise<void> {
    const { posts } = this.report
    if (item.type === 'nav_menu_item') {
      const entry = menuEntryOf(item)
      if (entry) this.menuEntries.push(entry)
      else this.skip(SKIP.noId)
      return
    }
    if (item.type === 'revision') return this.skip(SKIP.revisions, posts)
    if (INTERNAL_TYPES.has(item.type)) return this.skip(SKIP.internals, posts)
    const postType = this.runtime.content.getPostType(item.type)
    if (!postType) return this.skip(SKIP.type(item.type), posts)
    if (item.status === 'trash') return this.skip(SKIP.trash, posts)
    if (item.status === 'auto-draft') return this.skip(SKIP.autoDrafts, posts)
    if (item.id === null) return this.skip(SKIP.noId, posts)

    if (postType.hierarchical && item.parentId !== null) {
      const parent = await this.knownPost(item.parentId)
      if (!parent) {
        const waiting = this.postsAwaitingParent.get(item.parentId) ?? []
        waiting.push(item)
        this.postsAwaitingParent.set(item.parentId, waiting)
        return
      }
      await this.importPost(item, parent)
    } else {
      await this.importPost(item, null)
    }
    await this.releaseChildren(item.id)
  }

  /** A post from this run, or from an earlier one, by its old id. */
  private async knownPost(wpId: number): Promise<PostRef | null> {
    const known = this.postsByWpId.get(wpId)
    if (known) return known
    const recordedId = await this.recorded('post', String(wpId))
    if (!recordedId) return null
    const { db, schema } = this.queries
    const [row] = await db
      .select({
        id: schema.posts.id,
        type: schema.posts.type,
        slug: schema.posts.slug,
        title: schema.posts.title,
      })
      .from(schema.posts)
      .where(eq(schema.posts.id, recordedId))
    if (row) this.postsByWpId.set(wpId, row)
    return row ?? null
  }

  /** Brings in the posts that were waiting for this one to be their parent, and theirs in turn. */
  private async releaseChildren(wpId: number): Promise<void> {
    const queue = [wpId]
    while (queue.length > 0) {
      const parentWpId = queue.shift() as number
      const children = this.postsAwaitingParent.get(parentWpId)
      if (!children) continue
      this.postsAwaitingParent.delete(parentWpId)
      const parent = this.postsByWpId.get(parentWpId) ?? null
      for (const child of children) {
        if (!parent) this.noteOrphan(child)
        await this.importPost(child, parent)
        if (child.id !== null) queue.push(child.id)
      }
    }
  }

  private noteOrphan(item: WxrItem): void {
    this.note(
      line(item.title) || null,
      item.link || null,
      'Its parent wasn’t imported, so it’s at the top level.',
    )
  }

  /** Posts still waiting at the end have a parent that wasn't imported. */
  private async settlePosts(): Promise<void> {
    while (this.postsAwaitingParent.size > 0) {
      const [parentWpId, waiting] = this.postsAwaitingParent.entries().next().value as [
        number,
        WxrItem[],
      ]
      this.postsAwaitingParent.delete(parentWpId)
      for (const item of waiting) {
        this.noteOrphan(item)
        await this.importPost(item, null)
        if (item.id !== null) await this.releaseChildren(item.id)
      }
    }
  }

  /** The old site's status and date as a status and publication time here. */
  private statusOf(item: WxrItem): { status: PostStatus; publishedAt: Date | null; note?: string } {
    const date = item.dateGmt ?? wxrDate(item.date)
    const now = this.now()
    switch (item.status) {
      case 'publish':
      case 'future': {
        if (item.password) {
          return {
            status: 'draft',
            publishedAt: null,
            note: 'It was protected by a password on the old site. There are no passwords for posts here, so it’s a draft, until it can be public.',
          }
        }
        const publishedAt = date ?? now
        const status = publishedAt.getTime() > now.getTime() ? 'scheduled' : 'published'
        if (!date) {
          return { status, publishedAt, note: 'It had no publication date, so it’s dated today.' }
        }
        if (!item.dateGmt) {
          return {
            status,
            publishedAt,
            note: 'The old site didn’t record its time in UTC, so its local time was taken as UTC.',
          }
        }
        return { status, publishedAt }
      }
      case 'pending':
        return { status: 'pending', publishedAt: null }
      case 'private':
        return {
          status: 'draft',
          publishedAt: null,
          note: 'It was private on the old site. There are no private posts here, so it’s a draft, which only people who can edit see.',
        }
      case 'draft':
        return { status: 'draft', publishedAt: null }
      default:
        return {
          status: 'draft',
          publishedAt: null,
          note: `Its old status “${item.status}” has no match here, so it’s a draft.`,
        }
    }
  }

  /**
   * A free address: the slug as it was if nothing has it, or with a number on the end. Top-level pages
   * also stay clear of addresses the site uses for something else, such as /category.
   */
  private async freeSlug(type: string, parentId: string | null, base: string): Promise<string> {
    const { db, schema } = this.queries
    for (let attempt = 1; attempt <= MAX_SLUG_TRIES; attempt += 1) {
      const slug = attempt === 1 ? base : withSuffix(base, `-${attempt}`)
      if (await addressTaken(this.queries, this.runtime, { type, slug, parentId })) continue
      const [clash] = await db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(
          and(
            eq(schema.posts.type, type),
            eq(schema.posts.slug, slug),
            parentId === null ? isNull(schema.posts.parentId) : eq(schema.posts.parentId, parentId),
          ),
        )
        .limit(1)
      if (!clash) return slug
    }
    return withSuffix(base, `-${newId().slice(-8).toLowerCase()}`)
  }

  /** The post's terms here, made from what the post says when the export didn't list them. */
  private async termIdsOf(item: WxrItem): Promise<string[]> {
    const ids: string[] = []
    for (const term of item.terms) {
      if (term.taxonomy === 'nav_menu') continue
      const ref = await this.importTerm(
        {
          id: null,
          taxonomy: term.taxonomy,
          slug: term.slug,
          name: term.name,
          description: '',
          parentSlug: null,
        },
        true,
      )
      if (!ref || ids.includes(ref.id)) continue
      const taxonomy = this.taxonomies.get(ref.taxonomy)
      if (!taxonomy) continue
      if (!taxonomy.postTypes.includes(item.type)) await this.allowPostType(taxonomy, item.type)
      ids.push(ref.id)
    }
    return ids
  }

  private async importPost(item: WxrItem, parent: PostRef | null): Promise<void> {
    const wpId = item.id as number
    const title = line(item.title)
    const subject = title || null
    const link = item.link || null
    const remember = (ref: PostRef) => {
      this.postsByWpId.set(wpId, ref)
      const key = link ? linkKey(link) : null
      if (key) this.postsByLink.set(key, ref.id)
    }

    const { db, schema } = this.queries
    const recordedId = await this.recorded('post', String(wpId))
    if (recordedId) {
      const [row] = await db
        .select({
          id: schema.posts.id,
          type: schema.posts.type,
          slug: schema.posts.slug,
          title: schema.posts.title,
          createdAt: schema.posts.createdAt,
        })
        .from(schema.posts)
        .where(eq(schema.posts.id, recordedId))
      if (row) {
        remember(row)
        this.report.posts.existing += 1
        await this.postRedirects(item, row.id)
        await this.refreshMedia(row.id, item, subject, link)
        await this.importComments(row.id, item, row.createdAt)
        return
      }
    }

    const converted = convertContent(item.content, { gallery: this.galleryFor(item) })
    if (!astDocSchema.safeParse(converted.doc).success) {
      this.note(subject, link, 'Its content couldn’t be converted, so it wasn’t imported.')
      return this.skip(SKIP.invalidContent, this.report.posts)
    }
    for (const warning of converted.warnings) this.note(subject, link, warning)
    const { leftBehind } = await this.useLibrary(converted.doc, converted.images)
    if (leftBehind && this.fetcher) {
      this.note(subject, link, 'Some of its images or files still load from the old site.')
    }
    const featured = this.featuredImageOf(item)
    if (featured.missing && this.fetcher) {
      this.note(subject, link, 'Its featured image wasn’t brought in.')
    }

    if (parent && parent.type !== item.type) {
      this.note(subject, link, 'Its parent is a different kind of item, so it’s at the top level.')
      parent = null
    }
    const parentId = parent?.id ?? null
    const { status, publishedAt, note } = this.statusOf(item)
    if (note) this.note(subject, link, note)
    if (title.length > MAX_TITLE_LENGTH) {
      this.note(subject, link, `Its title was shortened to ${MAX_TITLE_LENGTH} characters.`)
    }
    if (item.sticky) {
      this.noteOnce('Some posts were sticky on the old site. There’s no sticky option here yet.')
    }

    const authorId = this.usersByLogin.get(item.creator) ?? this.options.fallbackAuthorId
    if (item.creator && !this.usersByLogin.has(item.creator)) {
      this.note(
        subject,
        link,
        `Its author “${item.creator}” isn’t in the export, so it’s credited to the person importing.`,
      )
    }

    const excerpt = plainText(item.excerpt)
    const seo = seoOf(item.meta)
    const meta: PostMeta = seo ? { seo } : {}
    const created = item.dateGmt ?? wxrDate(item.date) ?? this.now()
    const termIds = await this.termIdsOf(item)

    const wanted = wxrSlug(item.name) || slugify(title) || `${item.type}-${wpId}`
    for (let attempt = 0; ; attempt += 1) {
      const slug = await this.freeSlug(item.type, parentId, wanted)
      const post: Post = {
        id: newId(),
        type: item.type,
        slug,
        title: cut(title, MAX_TITLE_LENGTH),
        excerpt: excerpt ? cut(excerpt, MAX_EXCERPT_LENGTH) : null,
        contentAst: converted.doc,
        contentHtml: null,
        status,
        authorId,
        featuredImageId: featured.id,
        parentId,
        locale: null,
        direction: null,
        meta,
        commentsEnabled: item.commentStatus !== 'closed',
        version: 1,
        publishedAt,
        createdAt: created,
        updatedAt: item.modifiedGmt ?? created,
      }
      post.contentHtml = await renderContent(this.runtime, post)
      try {
        await this.write((tx) => [
          tx.insert(schema.posts).values(post),
          searchTextRow(tx, schema, post),
          tx.insert(schema.revisions).values({
            ...revisionFor(post, null, post.authorId, REVISION_MESSAGE),
            createdAt: post.updatedAt,
          }),
          ...termIds.map((termId, sortOrder) =>
            tx.insert(schema.termRelationships).values({ postId: post.id, termId, sortOrder }),
          ),
          this.record(tx, 'post', String(wpId), post.id, link),
        ])
      } catch (error) {
        // Someone took the address while this one was being saved.
        const violation = constraintViolation(error)
        const slugClash = violation?.kind === 'unique' && violation.target.includes('slug')
        if (slugClash && attempt < 2) continue
        throw error
      }
      if (slug !== wanted) {
        this.note(
          subject,
          link,
          `Its address ends in “${slug}” rather than “${wanted}”, which something here already has.`,
        )
      }
      remember({ id: post.id, type: post.type, slug, title: post.title })
      this.report.posts.imported += 1
      await this.postRedirects(item, post.id)
      await this.importComments(post.id, item, created)
      return
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Comments
  // -----------------------------------------------------------------------------------------------

  private commentStatus(approved: string) {
    switch (approved) {
      case '1':
      case 'approve':
        return 'approved' as const
      case 'spam':
        return 'spam' as const
      case 'trash':
      case 'post-trashed':
        return 'trash' as const
      default:
        return 'pending' as const
    }
  }

  /**
   * A post's comments not already brought in. Replies stay under what they reply to; a reply whose
   * comment was left out goes under that one's own parent, and replies nested deeper than threads go
   * here sit at the deepest level, where they can still be read.
   */
  private async importComments(postId: string, item: WxrItem, postDate: Date): Promise<void> {
    const { comments: counts } = this.report
    const all = new Map<number, WxrComment>()
    const kept = new Map<number, { comment: WxrComment; content: string }>()
    for (const comment of item.comments) {
      if (comment.id === null) {
        this.skip(SKIP.noId, counts)
        continue
      }
      all.set(comment.id, comment)
      const type = comment.type.trim()
      if (type === 'pingback' || type === 'trackback') {
        if (!this.options.includePingbacks) {
          this.skip(SKIP.pingbacks, counts)
          continue
        }
      } else if (type && type !== 'comment') {
        this.skip(SKIP.commentType(type), counts)
        continue
      }
      const content = plainText(comment.content)
      if (!content) {
        this.skip(SKIP.emptyComments, counts)
        continue
      }
      kept.set(comment.id, { comment, content })
    }
    if (kept.size === 0) return

    // What earlier runs brought in, unless it has since been deleted.
    const { db, schema } = this.queries
    const recorded = await this.recordedMany('comment', [...kept.keys()].map(String))
    const alive = new Set(
      (
        await inSlices([...recorded.values()], (slice) =>
          db
            .select({ id: schema.comments.id })
            .from(schema.comments)
            .where(inArray(schema.comments.id, slice)),
        )
      ).map((row) => row.id),
    )
    const targetIds = new Map<number, string>()
    const already = new Set<number>()
    for (const wpId of kept.keys()) {
      const id = recorded.get(String(wpId))
      if (id && alive.has(id)) {
        targetIds.set(wpId, id)
        already.add(wpId)
      } else targetIds.set(wpId, newId())
    }
    counts.existing += already.size

    /** The nearest ancestor that's coming across, skipping replies to comments left out. */
    const keptParent = (comment: WxrComment): number | null => {
      let parentId = comment.parentId
      for (let hops = 0; parentId !== null && !kept.has(parentId); hops += 1) {
        if (hops > all.size) return null
        parentId = all.get(parentId)?.parentId ?? null
      }
      return parentId === comment.id ? null : parentId
    }
    const depths = new Map<number, number>()
    const depthOf = (wpId: number): number => {
      const path: number[] = []
      let current: number | null = wpId
      while (current !== null && !depths.has(current)) {
        if (path.includes(current)) break
        path.push(current)
        const entry = kept.get(current)
        current = entry ? keptParent(entry.comment) : null
      }
      let depth = current !== null ? (depths.get(current) ?? 0) : 0
      for (const id of path.reverse()) {
        depth += 1
        depths.set(id, depth)
      }
      return depths.get(wpId) ?? 1
    }

    const rows: { wpId: number; row: NewComment }[] = []
    for (const [wpId, { comment, content }] of kept) {
      if (already.has(wpId)) continue
      let parentWpId = keptParent(comment)
      // A loop in the old site's data: the comment starts its own thread.
      if (parentWpId !== null && depthOf(parentWpId) >= depthOf(wpId)) parentWpId = null
      while (parentWpId !== null && depthOf(parentWpId) >= MAX_THREAD_DEPTH) {
        const parentEntry = kept.get(parentWpId)
        parentWpId = parentEntry ? keptParent(parentEntry.comment) : null
      }
      const created = comment.dateGmt ?? wxrDate(comment.date) ?? postDate
      const email = comment.authorEmail.trim().toLowerCase()
      const url = comment.authorUrl.trim()
      rows.push({
        wpId,
        row: {
          id: targetIds.get(wpId) as string,
          postId,
          parentId: parentWpId === null ? null : (targetIds.get(parentWpId) ?? null),
          authorId: comment.userId === null ? null : (this.usersByWpId.get(comment.userId) ?? null),
          authorName: cut(line(comment.author), 100) || 'Anonymous',
          authorEmail: emailSchema.safeParse(email).success ? email : null,
          authorUrl: httpUrlSchema.safeParse(url).success ? url : null,
          content,
          status: this.commentStatus(comment.approved.trim()),
          ipAddress: comment.authorIp.trim() || null,
          userAgent: null,
          createdAt: created,
          updatedAt: created,
        },
      })
    }
    // Parents before their replies, since a reply points at its parent's row.
    rows.sort((a, b) => depthOf(a.wpId) - depthOf(b.wpId))
    for (let start = 0; start < rows.length; start += COMMENT_BATCH) {
      const batch = rows.slice(start, start + COMMENT_BATCH)
      await this.write((tx) =>
        batch.flatMap(({ wpId, row }) => [
          tx.insert(schema.comments).values(row),
          this.record(tx, 'comment', String(wpId), row.id as string),
        ]),
      )
      counts.imported += batch.length
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Menus
  // -----------------------------------------------------------------------------------------------

  /** A link on the old site to something imported points at it here, wherever it ends up. */
  private customTarget(url: string): NavItem['target'] | null {
    const trimmed = url.trim()
    if (!trimmed) return null
    const key = /^https?:/i.test(trimmed) ? linkKey(trimmed) : null
    const postId = key ? this.postsByLink.get(key) : undefined
    if (postId) return { kind: 'post', postId }
    let target = trimmed
    const site = this.site
    for (const base of [site?.baseBlogUrl, site?.baseSiteUrl]) {
      if (!base) continue
      const prefix = base.replace(/\/+$/, '')
      if (target === prefix || target.startsWith(`${prefix}/`)) {
        target = target.slice(prefix.length) || '/'
        break
      }
    }
    if (target.length > 2048 || !isSafeUrl(target)) return null
    return { kind: 'url', url: target }
  }

  private targetOf(entry: MenuEntry): { target: NavItem['target']; label: string } | null {
    switch (entry.kind) {
      case 'post_type': {
        const post = entry.objectId === null ? undefined : this.postsByWpId.get(entry.objectId)
        return post ? { target: { kind: 'post', postId: post.id }, label: post.title } : null
      }
      case 'taxonomy': {
        const term = entry.objectId === null ? undefined : this.termsByWpId.get(entry.objectId)
        return term
          ? { target: { kind: 'url', url: termPath(term.taxonomy, term.slug) }, label: term.name }
          : null
      }
      case 'post_type_archive': {
        const type = this.runtime.content.getPostType(entry.object)
        return type?.hasArchive
          ? {
              target: { kind: 'url', url: postTypeArchivePath(type.slug) },
              label: type.labels.plural,
            }
          : null
      }
      default: {
        const target = this.customTarget(entry.url)
        return target ? { target, label: '' } : null
      }
    }
  }

  /** A menu's items as a tree, in the old site's order, at most as deep as menus go here. */
  private menuTree(entries: readonly MenuEntry[]): NavItem[] {
    const resolved = new Map<number, NavItem>()
    for (const entry of entries) {
      const found = this.targetOf(entry)
      if (!found) {
        this.skip(SKIP.menuItemsWithoutTarget, this.report.menus)
        continue
      }
      const label = cut(entry.title || found.label, MAX_LABEL_LENGTH).trim() || 'Link'
      resolved.set(entry.wpId, {
        id: newId(),
        label,
        target: found.target,
        openInNewTab: entry.newTab,
        children: [],
      })
    }
    const byId = new Map(entries.map((entry) => [entry.wpId, entry]))
    /** The nearest ancestor that made it, so a branch survives the loss of the item above it. */
    const parentOf = (entry: MenuEntry): number | null => {
      let parent = entry.parentWpId
      for (let hops = 0; parent !== null && !resolved.has(parent); hops += 1) {
        if (hops > entries.length) return null
        parent = byId.get(parent)?.parentWpId ?? null
      }
      return parent === entry.wpId ? null : parent
    }
    const ordered = [...entries]
      .filter((entry) => resolved.has(entry.wpId))
      .sort((a, b) => a.order - b.order || a.wpId - b.wpId)
    const childrenOf = new Map<number | null, MenuEntry[]>()
    for (const entry of ordered) {
      const parent = parentOf(entry)
      const list = childrenOf.get(parent) ?? []
      list.push(entry)
      childrenOf.set(parent, list)
    }
    const placed = new Set<number>()
    const build = (parent: number | null, depth: number): NavItem[] => {
      const items: NavItem[] = []
      for (const entry of childrenOf.get(parent) ?? []) {
        if (placed.has(entry.wpId)) continue
        placed.add(entry.wpId)
        const item = resolved.get(entry.wpId) as NavItem
        if (depth < MAX_MENU_DEPTH) item.children = build(entry.wpId, depth + 1)
        items.push(item)
        // At the deepest level, everything further down sits beside its ancestor.
        if (depth >= MAX_MENU_DEPTH) items.push(...build(entry.wpId, depth))
      }
      return items
    }
    const tree = build(null, 1)
    // Items caught in a loop of parents in the old site's data go at the end, rather than vanishing.
    for (const entry of ordered) {
      if (!placed.has(entry.wpId)) {
        placed.add(entry.wpId)
        tree.push(resolved.get(entry.wpId) as NavItem)
      }
    }
    return tree
  }

  /**
   * The old site keeps which menu shows where in the theme's settings, which exports leave out. So the
   * main menu fills an empty `primary` location and a footer menu an empty `footer`, the two most
   * themes have, and every other menu keeps its own name.
   */
  private async importMenus(): Promise<void> {
    const groups = new Map<string, MenuEntry[]>()
    for (const entry of this.menuEntries) {
      if (entry.status !== 'publish') {
        this.skip(SKIP.unsavedMenuItems, this.report.menus)
        continue
      }
      if (!entry.menuSlug) {
        this.skip(SKIP.menuItemsWithoutMenu, this.report.menus)
        continue
      }
      const list = groups.get(entry.menuSlug) ?? []
      list.push(entry)
      groups.set(entry.menuSlug, list)
    }
    if (groups.size === 0) return
    // Pages a menu links to may have come in on an earlier run, with a different export.
    for (const entry of this.menuEntries) {
      if (entry.kind === 'post_type' && entry.objectId !== null)
        await this.knownPost(entry.objectId)
    }

    const { db, schema } = this.queries
    const [row] = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, 'nav.menus'))
    const parsed = navMenusSchema.safeParse(row?.value)
    const menus: Record<string, NavItem[]> = parsed.success
      ? { ...parsed.data }
      : { ...settingsDefaults['nav.menus'] }
    const isFree = (key: string) => (menus[key]?.length ?? 0) === 0

    const fresh: string[] = []
    for (const slug of groups.keys()) {
      const key = await this.recorded('menu', slug)
      if (key && (menus[key]?.length ?? 0) > 0) this.report.menus.existing += 1
      else fresh.push(slug)
    }
    if (fresh.length === 0) return

    const chosen = new Map<string, string>()
    const claim = (pattern: RegExp, location: string, fallback: boolean) => {
      if (!isFree(location) || [...chosen.values()].includes(location)) return
      const open = fresh.filter((slug) => !chosen.has(slug))
      const match = open.find((slug) => pattern.test(slug)) ?? (fallback ? open[0] : undefined)
      if (match) chosen.set(match, location)
    }
    claim(/primary|main|header|top|nav/, 'primary', true)
    claim(/footer|bottom/, 'footer', false)
    for (const [index, slug] of fresh.entries()) {
      if (chosen.has(slug)) continue
      const base = identifierSchema.safeParse(wxrSlug(slug)).success
        ? wxrSlug(slug)
        : `menu-${index + 1}`
      let key = base
      for (let n = 2; !isFree(key) || [...chosen.values()].includes(key); n += 1) {
        key = `${cut(base, 60)}-${n}`
      }
      chosen.set(slug, key)
    }

    for (const slug of fresh) {
      const key = chosen.get(slug) as string
      menus[key] = this.menuTree(groups.get(slug) ?? [])
      const name = this.menuNames.get(slug) ?? slug
      this.note(null, null, `The old site’s menu “${name}” is the “${key}” menu here.`)
      this.report.menus.imported += 1
    }
    const value = navMenusSchema.parse(menus)
    const autoload = (autoloadSettingsKeys as readonly string[]).includes('nav.menus')
    await this.write((tx) => [
      tx
        .insert(schema.settings)
        .values({ key: 'nav.menus', value, autoload })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value, autoload, updatedAt: this.now() },
        }),
      ...fresh.map((slug) => this.record(tx, 'menu', slug, chosen.get(slug) as string)),
    ])
  }
}

/**
 * Imports a WXR export, from a string or a stream of its bytes. Throws `WxrError` for a file
 * that isn't a WXR export; anything already imported by then stays, and running it again picks
 * up where it stopped.
 */
export async function importWxr(
  runtime: Runtime,
  source: ImportSource,
  options: WxrImportOptions,
): Promise<ImportReport> {
  if ((options.role as Role | undefined) === 'super_admin') {
    throw new WxrImportError('People can’t be imported as super admins. Choose a lower role.')
  }
  const { db, schema } = commonQueries(runtime.handle)
  const [author] = await db
    .select({ id: schema.users.id, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.id, options.fallbackAuthorId))
  if (!author) throw new WxrImportError('The person to credit posts to doesn’t exist.')
  return new WxrImport(runtime, options, author).run(source)
}
