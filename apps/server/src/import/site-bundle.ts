import type { Media, Post } from '@funa-cms/db'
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
  autoloadSettingsKeys,
  can,
  commentStatusSchema,
  dateTimeSchema,
  HTML_ELEMENT_TYPE,
  idSchema,
  isSitePartSlug,
  MAX_SLUG_LENGTH,
  newId,
  type PostMeta,
  type Role,
  redirectTargets,
  roleSchema,
  SAVED_SECTION_TYPE,
  type SettingsKey,
  SITE_PART_TYPE,
  settingsSchemas,
  slugSchema,
  textDirectionSchema,
} from '@funa-cms/shared'
import { and, asc, eq, gt, inArray, isNull, ne } from 'drizzle-orm'
import { z } from 'zod'
import { cacheTags, invalidate } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { mediaUrl, storeMedia } from '../services/media'
import { addressTaken, renderContent, revisionFor, searchTextRow } from '../services/posts'
import { createMediaDownloader, MediaFetchError, type MediaFetcher } from './media-download'
import type { ImportNote, ImportReport, ImportTally } from './wxr'

/**
 * A whole site as one file, for moving it to another server or keeping a copy: its settings, people
 * who wrote or uploaded anything, categories, tags and other terms, every post of every type with its
 * terms, the media library's details, comments and old addresses. What's sent with forms, sign-ins,
 * passwords and plugins' own settings stay behind, and files are fetched from the old site's addresses
 * when it's brought in, so the old site must still be up then.
 *
 * Everything keeps its id, so bringing the same file in again, or a newer one, adds only what's new:
 * what's here already is left as it is, including any changes made to it since.
 */

export const SITE_BUNDLE_FORMAT = 'funa-cms-site'
export const SITE_BUNDLE_VERSION = 1

/** Settings a bundle carries. Plugins' own settings can hold keys for other services, so they stay. */
const BUNDLED_SETTINGS = [
  'site.general',
  'site.reading',
  'theme.active',
  'nav.menus',
  'comments.policy',
  'media.images',
  'forms.notify',
  'site.css',
] as const satisfies readonly SettingsKey[]

const PAGE = 200
const MAX_NOTES = 2000
const REVISION_MESSAGE = 'Imported from another site'

// -------------------------------------------------------------------------------------------------
// Export
// -------------------------------------------------------------------------------------------------

const iso = (date: Date | null) => (date ? date.toISOString() : null)

/** Rows of a table in id order, a page at a time, so a large site never sits in memory at once. */
async function* pages<T extends { id: string }>(
  read: (after: string | null) => Promise<T[]>,
): AsyncGenerator<T[]> {
  let after: string | null = null
  for (;;) {
    const rows = await read(after)
    if (rows.length === 0) return
    yield rows
    if (rows.length < PAGE) return
    after = rows[rows.length - 1]?.id ?? null
  }
}

/**
 * The site as a stream of JSON. Each part is written as it's read, so the whole never has to fit in
 * memory on the server.
 */
export function exportSite(runtime: Runtime): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const after = (column: Parameters<typeof gt>[0], id: string | null) =>
    id === null ? undefined : gt(column, id)

  async function* parts(): AsyncGenerator<string> {
    const settingRows = await db
      .select({ key: schema.settings.key, value: schema.settings.value })
      .from(schema.settings)
      .where(inArray(schema.settings.key, [...BUNDLED_SETTINGS]))
    const settings: Record<string, unknown> = {}
    for (const row of settingRows) settings[row.key] = row.value
    const general = settingsSchemas['site.general'].safeParse(settings['site.general'])
    const site = {
      url: general.success ? general.data.url : null,
      title: general.success ? general.data.title : null,
      // Where the files are, which may be another host than the site's own.
      media: mediaUrl(runtime.config, ''),
    }
    yield `{"format":${JSON.stringify(SITE_BUNDLE_FORMAT)},"version":${SITE_BUNDLE_VERSION},"exportedAt":${JSON.stringify(new Date().toISOString())},"site":${JSON.stringify(site)},"settings":${JSON.stringify(settings)}`

    // People who wrote, commented or uploaded anything: enough to keep every byline.
    const people = new Set<string>()
    const bylines = await Promise.all([
      db.select({ id: schema.posts.authorId }).from(schema.posts).groupBy(schema.posts.authorId),
      db
        .select({ id: schema.comments.authorId })
        .from(schema.comments)
        .groupBy(schema.comments.authorId),
      db
        .select({ id: schema.media.uploadedBy })
        .from(schema.media)
        .groupBy(schema.media.uploadedBy),
    ])
    for (const rows of bylines) for (const row of rows) if (row.id) people.add(row.id)
    yield ',"users":['
    let first = true
    for (const slice of chunk([...people], PAGE)) {
      const rows = await db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.users.role,
        })
        .from(schema.users)
        .where(inArray(schema.users.id, slice))
      for (const row of rows) {
        yield `${first ? '' : ','}${JSON.stringify(row)}`
        first = false
      }
    }

    const taxonomies = await db.select().from(schema.taxonomies).orderBy(asc(schema.taxonomies.id))
    const taxonomySlugs = new Map(taxonomies.map((row) => [row.id, row.slug]))
    yield `],"taxonomies":${JSON.stringify(
      taxonomies.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        hierarchical: row.hierarchical,
        postTypes: row.postTypes,
      })),
    )},"terms":[`
    first = true
    for await (const rows of pages((id) =>
      db
        .select()
        .from(schema.terms)
        .where(after(schema.terms.id, id))
        .orderBy(asc(schema.terms.id))
        .limit(PAGE),
    )) {
      for (const row of rows) {
        const term = {
          id: row.id,
          taxonomy: taxonomySlugs.get(row.taxonomyId) ?? null,
          parentId: row.parentId,
          slug: row.slug,
          name: row.name,
          description: row.description,
          meta: row.meta,
        }
        yield `${first ? '' : ','}${JSON.stringify(term)}`
        first = false
      }
    }

    yield '],"media":['
    first = true
    for await (const rows of pages((id) =>
      db
        .select()
        .from(schema.media)
        .where(after(schema.media.id, id))
        .orderBy(asc(schema.media.id))
        .limit(PAGE),
    )) {
      for (const row of rows) {
        const item = {
          id: row.id,
          filename: row.filename,
          mimeType: row.mimeType,
          url: mediaUrl(runtime.config, row.storageKey),
          // What content may still point at: the address recorded when it was uploaded.
          storedUrl: row.url,
          altText: row.altText,
          caption: row.caption,
          uploadedBy: row.uploadedBy,
          createdAt: iso(row.createdAt),
          variants: row.variants.map((variant) => ({
            format: variant.format,
            width: variant.width,
            url: mediaUrl(runtime.config, variant.key),
          })),
        }
        yield `${first ? '' : ','}${JSON.stringify(item)}`
        first = false
      }
    }

    yield '],"posts":['
    first = true
    for await (const rows of pages((id) =>
      db
        .select()
        .from(schema.posts)
        .where(after(schema.posts.id, id))
        .orderBy(asc(schema.posts.id))
        .limit(PAGE),
    )) {
      const links = await db
        .select({
          postId: schema.termRelationships.postId,
          termId: schema.termRelationships.termId,
          sortOrder: schema.termRelationships.sortOrder,
        })
        .from(schema.termRelationships)
        .where(
          inArray(
            schema.termRelationships.postId,
            rows.map((row) => row.id),
          ),
        )
      const termsOf = new Map<string, { termId: string; sortOrder: number }[]>()
      for (const link of links) {
        const list = termsOf.get(link.postId) ?? []
        list.push(link)
        termsOf.set(link.postId, list)
      }
      for (const row of rows) {
        const post = {
          id: row.id,
          type: row.type,
          slug: row.slug,
          title: row.title,
          excerpt: row.excerpt,
          contentAst: row.contentAst,
          status: row.status,
          authorId: row.authorId,
          featuredImageId: row.featuredImageId,
          parentId: row.parentId,
          locale: row.locale,
          direction: row.direction,
          meta: row.meta,
          commentsEnabled: row.commentsEnabled,
          publishedAt: iso(row.publishedAt),
          createdAt: iso(row.createdAt),
          updatedAt: iso(row.updatedAt),
          terms: (termsOf.get(row.id) ?? [])
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((link) => link.termId),
        }
        yield `${first ? '' : ','}${JSON.stringify(post)}`
        first = false
      }
    }

    // Spam is left behind; addresses and browsers people commented from too, which aren't the site's.
    yield '],"comments":['
    first = true
    for await (const rows of pages((id) =>
      db
        .select()
        .from(schema.comments)
        .where(and(after(schema.comments.id, id), ne(schema.comments.status, 'spam')))
        .orderBy(asc(schema.comments.id))
        .limit(PAGE),
    )) {
      for (const row of rows) {
        const comment = {
          id: row.id,
          postId: row.postId,
          parentId: row.parentId,
          authorId: row.authorId,
          authorName: row.authorName,
          authorEmail: row.authorEmail,
          authorUrl: row.authorUrl,
          content: row.content,
          status: row.status,
          createdAt: iso(row.createdAt),
        }
        yield `${first ? '' : ','}${JSON.stringify(comment)}`
        first = false
      }
    }

    yield '],"redirects":['
    first = true
    let lastPath: string | null = null
    for (;;) {
      const rows = await db
        .select({
          path: schema.redirects.path,
          targetKind: schema.redirects.targetKind,
          targetId: schema.redirects.targetId,
        })
        .from(schema.redirects)
        .where(lastPath === null ? undefined : gt(schema.redirects.path, lastPath))
        .orderBy(asc(schema.redirects.path))
        .limit(PAGE)
      for (const row of rows) {
        yield `${first ? '' : ','}${JSON.stringify(row)}`
        first = false
      }
      if (rows.length < PAGE) break
      lastPath = rows[rows.length - 1]?.path ?? null
    }
    yield ']}\n'
  }

  const source = parts()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await source.next()
        if (done) controller.close()
        else controller.enqueue(encoder.encode(value))
      } catch (error) {
        console.error('[export] The export stopped', error)
        controller.error(error)
      }
    },
    async cancel() {
      await source.return(undefined)
    },
  })
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const slices: T[][] = []
  for (let index = 0; index < items.length; index += size)
    slices.push(items.slice(index, index + size))
  return slices
}

// -------------------------------------------------------------------------------------------------
// The file's shape. Each item is checked on its own, so one damaged item is left out, not the lot.
// -------------------------------------------------------------------------------------------------

const httpUrl = z.url({ protocol: /^https?$/ }).max(2048)
const date = dateTimeSchema.nullable().catch(null)
const text = (max: number) => z.string().max(max)

const bundleSchema = z.object({
  format: z.literal(SITE_BUNDLE_FORMAT),
  version: z.number().int(),
  site: z
    .object({ url: z.string().nullable().catch(null), media: z.string().nullable().catch(null) })
    .catch({ url: null, media: null }),
  settings: z.record(z.string(), z.unknown()).catch({}),
  users: z.array(z.unknown()).catch([]),
  taxonomies: z.array(z.unknown()).catch([]),
  terms: z.array(z.unknown()).catch([]),
  media: z.array(z.unknown()).catch([]),
  posts: z.array(z.unknown()).catch([]),
  comments: z.array(z.unknown()).catch([]),
  redirects: z.array(z.unknown()).catch([]),
})

const userSchema = z.object({
  id: idSchema,
  name: text(100).min(1),
  email: z.email().max(254),
  role: roleSchema.catch('subscriber'),
})

const taxonomySchema = z.object({
  id: idSchema,
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_-]*$/),
  name: text(200).min(1),
  description: text(5000).nullable().catch(null),
  hierarchical: z.boolean().catch(false),
  postTypes: z.array(z.string().max(64)).max(100).catch(['post']),
})

const termSchema = z.object({
  id: idSchema,
  taxonomy: z.string().min(1).max(64),
  parentId: idSchema.nullable().catch(null),
  slug: slugSchema,
  name: text(200).min(1),
  description: text(5000).nullable().catch(null),
  meta: z.record(z.string(), z.unknown()).catch({}),
})

const mediaSchema = z.object({
  id: idSchema,
  filename: text(255).min(1),
  url: httpUrl,
  storedUrl: z.string().max(2048).nullable().catch(null),
  altText: text(1000).nullable().catch(null),
  caption: text(5000).nullable().catch(null),
  uploadedBy: idSchema.nullable().catch(null),
  createdAt: date,
  variants: z
    .array(z.object({ format: z.string().max(10), width: z.number().int(), url: z.string() }))
    .max(50)
    .catch([]),
})

const postSchema = z.object({
  id: idSchema,
  type: z.string().min(1).max(64),
  slug: z.string().max(MAX_SLUG_LENGTH),
  title: z.string(),
  excerpt: z.string().nullable(),
  contentAst: z.unknown(),
  status: z.string(),
  authorId: idSchema.nullable().catch(null),
  featuredImageId: idSchema.nullable().catch(null),
  parentId: idSchema.nullable().catch(null),
  locale: z.string().nullable().catch(null),
  direction: textDirectionSchema.nullable().catch(null),
  meta: z.record(z.string(), z.unknown()).catch({}),
  commentsEnabled: z.boolean().catch(true),
  publishedAt: date,
  createdAt: date,
  updatedAt: date,
  terms: z.array(idSchema).max(1000).catch([]),
})

const commentSchema = z.object({
  id: idSchema,
  postId: idSchema,
  parentId: idSchema.nullable().catch(null),
  authorId: idSchema.nullable().catch(null),
  authorName: text(100).min(1),
  authorEmail: z.email().max(254).nullable().catch(null),
  authorUrl: httpUrl.nullable().catch(null),
  content: text(10_000).min(1),
  status: commentStatusSchema.exclude(['spam']),
  createdAt: date,
})

const redirectSchema = z.object({
  path: z.string().min(1).max(2048),
  targetKind: z.enum(redirectTargets),
  targetId: idSchema,
})

type BundlePost = z.output<typeof postSchema>

// -------------------------------------------------------------------------------------------------
// Import
// -------------------------------------------------------------------------------------------------

export class SiteImportError extends Error {
  override name = 'SiteImportError'
}

export interface SiteImportOptions {
  /** Who gets posts whose author isn't in the file, and is credited with the files fetched. */
  fallbackAuthorId: string
  /** Use the file's settings: title, menus, theme and look, home page, comments and the site's CSS. */
  includeSettings?: boolean
  /** Fetch the files from the old site. On by default, when the server has file storage. */
  includeMedia?: boolean
  /** How files are fetched, given the old site's own hosts. Downloads them by default. */
  mediaFetcher?: (ownHosts: readonly string[]) => MediaFetcher
  onProgress?: (report: ImportReport) => void
}

const tally = (): ImportTally => ({ imported: 0, existing: 0, skipped: 0 })

const SKIP = {
  damaged: 'Items the file has damaged or incomplete',
  unknownType: 'Posts of a kind this site doesn’t have, from a plugin that isn’t here',
  partHere: 'Headers, footers and templates this site already has its own of',
  noPost: 'Comments on posts that weren’t brought in',
  mediaOff: 'Files, as bringing them in was turned off',
  noStorage: 'Files, as this server has no file storage set up',
  mediaFailed: 'Files that couldn’t be fetched from the old site',
  redirectHere: 'Old addresses this site already redirects',
  redirectTarget: 'Old addresses leading to something that wasn’t brought in',
} as const

class SiteImport {
  private readonly queries: CommonQueries
  private readonly report: ImportReport
  private wroteAnything = false
  private readonly canWriteCode: boolean
  private fetcher: MediaFetcher | null = null
  private readonly users = new Map<string, string>()
  private readonly taxonomies = new Map<string, string>()
  private readonly terms = new Map<string, string>()
  private readonly media = new Map<string, string>()
  /** Old files' addresses, with their copies', and what each is here. */
  private readonly urls = new Map<string, string>()
  private readonly posts = new Set<string>()

  constructor(
    private readonly runtime: Runtime,
    private readonly options: SiteImportOptions,
    private readonly actor: Actor,
  ) {
    this.queries = commonQueries(runtime.handle)
    this.canWriteCode = can(actor.role, 'code.manage')
    this.report = {
      source: '',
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

  private note(subject: string | null, message: string): void {
    if (this.report.notes.length >= MAX_NOTES) {
      this.report.moreNotes += 1
      return
    }
    const note: ImportNote = { subject, link: null, message }
    this.report.notes.push(note)
  }

  private readonly notedOnce = new Set<string>()
  private noteOnce(message: string): void {
    if (this.notedOnce.has(message)) return
    this.notedOnce.add(message)
    this.note(null, message)
  }

  private skip(reason: string, group?: ImportTally): void {
    this.report.skipped[reason] = (this.report.skipped[reason] ?? 0) + 1
    if (group) group.skipped += 1
  }

  private progress(): void {
    this.options.onProgress?.(this.report)
  }

  private async write(build: (db: CommonDatabase) => readonly PromiseLike<unknown>[]) {
    await atomicWrite(this.runtime.handle, build)
    this.wroteAnything = true
  }

  /** Whether a row with this id is here already, in one of the tables a bundle fills. */
  private async exists(
    table: 'users' | 'taxonomies' | 'terms' | 'media' | 'posts' | 'comments',
    id: string,
  ): Promise<boolean> {
    const { db, schema } = this.queries
    const rows = await (() => {
      switch (table) {
        case 'users':
          return db
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(eq(schema.users.id, id))
        case 'taxonomies':
          return db
            .select({ id: schema.taxonomies.id })
            .from(schema.taxonomies)
            .where(eq(schema.taxonomies.id, id))
        case 'terms':
          return db
            .select({ id: schema.terms.id })
            .from(schema.terms)
            .where(eq(schema.terms.id, id))
        case 'media':
          return db
            .select({ id: schema.media.id })
            .from(schema.media)
            .where(eq(schema.media.id, id))
        case 'posts':
          return db
            .select({ id: schema.posts.id })
            .from(schema.posts)
            .where(eq(schema.posts.id, id))
        case 'comments':
          return db
            .select({ id: schema.comments.id })
            .from(schema.comments)
            .where(eq(schema.comments.id, id))
      }
    })()
    return rows.length > 0
  }

  async run(raw: unknown): Promise<ImportReport> {
    const parsed = bundleSchema.safeParse(raw)
    if (!parsed.success) {
      throw new SiteImportError(
        'This isn’t a site export from Funa CMS. Export it under Import and export on the old site, and choose that file.',
      )
    }
    const bundle = parsed.data
    if (bundle.version > SITE_BUNDLE_VERSION) {
      throw new SiteImportError(
        'This export comes from a newer version of Funa CMS. Update this site, then import it.',
      )
    }
    const origin = bundle.site.url && URL.canParse(bundle.site.url) ? bundle.site.url : 'unknown'
    this.report.source = `site:${origin.replace(/\/+$/, '')}`
    try {
      this.setUpMedia([bundle.site.url, bundle.site.media])
      for (const item of bundle.users) await this.importUser(item)
      this.progress()
      for (const item of bundle.taxonomies) await this.importTaxonomy(item)
      await this.importTerms(bundle.terms)
      this.progress()
      for (const item of bundle.media) {
        await this.importMedia(item)
        this.progress()
      }
      await this.importPosts(bundle.posts)
      await this.importComments(bundle.comments)
      for (const item of bundle.redirects) await this.importRedirect(item)
      if (this.options.includeSettings !== false) await this.importSettings(bundle.settings)
      this.progress()
      return this.report
    } finally {
      // One move of the site-wide tag clears every cached page, including those cached while this ran.
      if (this.wroteAnything) await invalidate(this.runtime.handle, [cacheTags.site])
    }
  }

  // -----------------------------------------------------------------------------------------------
  // People
  // -----------------------------------------------------------------------------------------------

  /**
   * The same person here, by email address, or a new account for them, which has no password until
   * someone sets one. Nobody comes in as a super admin from a file: they'd get the whole site.
   */
  private async importUser(raw: unknown): Promise<void> {
    const parsed = userSchema.safeParse(raw)
    if (!parsed.success) return this.skip(SKIP.damaged, this.report.users)
    const user = parsed.data
    const email = user.email.trim().toLowerCase()
    const { db, schema } = this.queries
    const [same] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
    if (same) {
      this.users.set(user.id, same.id)
      this.report.users.existing += 1
      return
    }
    const role: Role = user.role === 'super_admin' ? 'editor' : user.role
    if (user.role === 'super_admin') {
      this.note(
        user.name,
        'Was a super admin on the old site, and is an editor here. Make them a super admin in Users if they should be one.',
      )
    }
    const id = (await this.exists('users', user.id)) ? newId() : user.id
    try {
      await this.write((tx) => [
        // Vouched for by whoever exported the site, so it counts as confirmed.
        tx
          .insert(schema.users)
          .values({ id, name: user.name.trim() || email, email, role, emailVerified: true }),
      ])
    } catch (error) {
      // Someone signed up with this address while the import ran.
      if (constraintViolation(error)?.kind !== 'unique') throw error
      const [taken] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
      if (!taken) throw error
      this.users.set(user.id, taken.id)
      this.report.users.existing += 1
      return
    }
    this.users.set(user.id, id)
    this.report.users.imported += 1
    this.noteOnce(
      'People brought in have no password, so they can’t sign in yet. Set one for each in Users.',
    )
  }

  // -----------------------------------------------------------------------------------------------
  // Taxonomies and terms
  // -----------------------------------------------------------------------------------------------

  private async importTaxonomy(raw: unknown): Promise<void> {
    const parsed = taxonomySchema.safeParse(raw)
    if (!parsed.success) return this.skip(SKIP.damaged)
    const taxonomy = parsed.data
    const { db, schema } = this.queries
    const [same] = await db
      .select({ id: schema.taxonomies.id })
      .from(schema.taxonomies)
      .where(eq(schema.taxonomies.slug, taxonomy.slug))
    if (same) {
      this.taxonomies.set(taxonomy.slug, same.id)
      return
    }
    const id = (await this.exists('taxonomies', taxonomy.id)) ? newId() : taxonomy.id
    await this.write((tx) => [
      tx.insert(schema.taxonomies).values({
        id,
        slug: taxonomy.slug,
        name: taxonomy.name,
        description: taxonomy.description,
        hierarchical: taxonomy.hierarchical,
        postTypes: taxonomy.postTypes,
      }),
    ])
    this.taxonomies.set(taxonomy.slug, id)
  }

  /** Parents before their children, so each can point at its parent here. */
  private async importTerms(raw: readonly unknown[]): Promise<void> {
    const terms: z.output<typeof termSchema>[] = []
    for (const item of raw) {
      const parsed = termSchema.safeParse(item)
      if (parsed.success) terms.push(parsed.data)
      else this.skip(SKIP.damaged, this.report.terms)
    }
    const byId = new Map(terms.map((term) => [term.id, term]))
    const depth = new Map<string, number>()
    const depthOf = (term: z.output<typeof termSchema>, seen = new Set<string>()): number => {
      const known = depth.get(term.id)
      if (known !== undefined) return known
      const parent = term.parentId ? byId.get(term.parentId) : undefined
      // A parent that loops back counts as none.
      const value = parent && !seen.has(parent.id) ? depthOf(parent, seen.add(term.id)) + 1 : 0
      depth.set(term.id, value)
      return value
    }
    const ordered = [...terms].sort((a, b) => depthOf(a) - depthOf(b))
    const { db, schema } = this.queries
    for (const term of ordered) {
      const taxonomyId = this.taxonomies.get(term.taxonomy)
      if (!taxonomyId) {
        this.skip(SKIP.damaged, this.report.terms)
        continue
      }
      const [same] = await db
        .select({ id: schema.terms.id })
        .from(schema.terms)
        .where(and(eq(schema.terms.taxonomyId, taxonomyId), eq(schema.terms.slug, term.slug)))
      if (same) {
        this.terms.set(term.id, same.id)
        this.report.terms.existing += 1
        continue
      }
      const id = (await this.exists('terms', term.id)) ? newId() : term.id
      const parentId = term.parentId ? (this.terms.get(term.parentId) ?? null) : null
      await this.write((tx) => [
        tx.insert(schema.terms).values({
          id,
          taxonomyId,
          parentId: parentId === id ? null : parentId,
          slug: term.slug,
          name: term.name,
          description: term.description,
          meta: term.meta,
        }),
      ])
      this.terms.set(term.id, id)
      this.report.terms.imported += 1
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Files
  // -----------------------------------------------------------------------------------------------

  private setUpMedia(addresses: readonly (string | null)[]): void {
    if (this.options.includeMedia === false) return
    if (!this.runtime.media.storage) return
    const hosts = new Set<string>()
    for (const address of addresses) {
      if (address && URL.canParse(address)) hosts.add(new URL(address).host.toLowerCase())
    }
    const make =
      this.options.mediaFetcher ??
      ((ownHosts: readonly string[]) =>
        createMediaDownloader({ maxBytes: this.runtime.config.media.maxUploadBytes, ownHosts }))
    this.fetcher = make([...hosts])
  }

  /** Remembers what an old file's addresses, and its copies', are here. */
  private mapAddresses(item: z.output<typeof mediaSchema>, row: Media): void {
    const here = mediaUrl(this.runtime.config, row.storageKey)
    this.urls.set(item.url, here)
    if (item.storedUrl) this.urls.set(item.storedUrl, here)
    for (const variant of item.variants) {
      const copy = row.variants.find(
        (each) => each.format === variant.format && each.width === variant.width,
      )
      this.urls.set(variant.url, copy ? mediaUrl(this.runtime.config, copy.key) : here)
    }
  }

  private async importMedia(raw: unknown): Promise<void> {
    const parsed = mediaSchema.safeParse(raw)
    const tallied = this.report.media
    if (!parsed.success) return this.skip(SKIP.damaged, tallied)
    const item = parsed.data
    const { db, schema } = this.queries
    const [same] = await db.select().from(schema.media).where(eq(schema.media.id, item.id))
    if (same) {
      this.media.set(item.id, same.id)
      this.mapAddresses(item, same)
      tallied.existing += 1
      return
    }
    if (!this.fetcher) {
      this.skip(this.options.includeMedia === false ? SKIP.mediaOff : SKIP.noStorage, tallied)
      this.noteOnce('Files weren’t brought in, so pages still show them from the old site.')
      return
    }
    try {
      const file = await this.fetcher(item.url)
      const uploader = item.uploadedBy ? (this.users.get(item.uploadedBy) ?? null) : null
      const { row, reused } = await storeMedia(
        { runtime: this.runtime, actor: this.actor },
        {
          bytes: file.bytes,
          filename: item.filename,
          altText: item.altText,
          caption: item.caption,
          uploadedBy: uploader ?? this.options.fallbackAuthorId,
          ...(item.createdAt ? { createdAt: item.createdAt } : {}),
        },
        { announce: false, reuseIdentical: true, id: item.id },
      )
      this.media.set(item.id, row.id)
      this.mapAddresses(item, row)
      if (reused) tallied.existing += 1
      else tallied.imported += 1
    } catch (error) {
      const reason =
        error instanceof MediaFetchError || error instanceof ApiError ? error.message : null
      if (reason === null) throw error
      this.skip(SKIP.mediaFailed, tallied)
      this.note(item.filename, `Couldn’t be brought in: ${reason}`)
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Posts
  // -----------------------------------------------------------------------------------------------

  /**
   * What a post points at, pointed at what it is here: files by id and address, and HTML elements
   * left out when the person importing can't add code.
   */
  private mapContent(document: AstDoc): { doc: AstDoc; droppedCode: boolean } {
    let droppedCode = false
    const mapValue = (value: unknown): unknown => {
      if (typeof value === 'string') return this.urls.get(value) ?? this.media.get(value) ?? value
      if (Array.isArray(value)) return value.map(mapValue)
      if (value && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>).map(([key, each]) => [
            key,
            mapValue(each),
          ]),
        )
      }
      return value
    }
    const mapNode = (node: AstNode): AstNode | null => {
      if (node.type === HTML_ELEMENT_TYPE && !this.canWriteCode) {
        droppedCode = true
        return null
      }
      const next: AstNode = { ...node }
      if (node.attrs) next.attrs = mapValue(node.attrs) as Record<string, unknown>
      if (node.marks) {
        next.marks = node.marks.map((mark) =>
          mark.attrs ? { ...mark, attrs: mapValue(mark.attrs) as Record<string, unknown> } : mark,
        )
      }
      if (node.content) {
        next.content = node.content.map(mapNode).filter((child): child is AstNode => child !== null)
      }
      return next
    }
    const content = document.content
      .map(mapNode)
      .filter((child): child is AstNode => child !== null)
    return { doc: { ...document, content }, droppedCode }
  }

  private mapMeta(meta: Record<string, unknown>): { meta: PostMeta; droppedCode: boolean } {
    const next: Record<string, unknown> = { ...meta }
    const seo = next['seo']
    if (seo && typeof seo === 'object' && !Array.isArray(seo)) {
      const ogImageId = (seo as Record<string, unknown>)['ogImageId']
      if (typeof ogImageId === 'string') {
        const here = this.media.get(ogImageId)
        const { ogImageId: _gone, ...rest } = seo as Record<string, unknown>
        next['seo'] = here ? { ...rest, ogImageId: here } : rest
      }
    }
    let droppedCode = false
    if (!this.canWriteCode && typeof next['css'] === 'string' && next['css'].trim() !== '') {
      delete next['css']
      droppedCode = true
    }
    return { meta: next as PostMeta, droppedCode }
  }

  private async freeSlug(type: string, parentId: string | null, base: string): Promise<string> {
    const { db, schema } = this.queries
    for (let attempt = 1; attempt <= 50; attempt += 1) {
      const suffix = attempt === 1 ? '' : `-${attempt}`
      const slug = `${base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`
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
    return `${base.slice(0, MAX_SLUG_LENGTH - 9)}-${newId().slice(-8).toLowerCase()}`
  }

  /**
   * Saved sections first, since other pages draw them when they're saved, then parents before their
   * children, which must point at them.
   */
  private async importPosts(raw: readonly unknown[]): Promise<void> {
    const posts: BundlePost[] = []
    for (const item of raw) {
      const parsed = postSchema.safeParse(item)
      if (parsed.success) posts.push(parsed.data)
      else this.skip(SKIP.damaged, this.report.posts)
    }
    const byId = new Map(posts.map((post) => [post.id, post]))
    const depth = new Map<string, number>()
    const depthOf = (post: BundlePost, seen = new Set<string>()): number => {
      const known = depth.get(post.id)
      if (known !== undefined) return known
      const parent = post.parentId ? byId.get(post.parentId) : undefined
      const value = parent && !seen.has(parent.id) ? depthOf(parent, seen.add(post.id)) + 1 : 0
      depth.set(post.id, value)
      return value
    }
    const rank = (post: BundlePost) => (post.type === SAVED_SECTION_TYPE ? 0 : 1)
    const ordered = [...posts].sort(
      (a, b) => rank(a) - rank(b) || depthOf(a) - depthOf(b) || a.id.localeCompare(b.id),
    )
    for (const post of ordered) {
      await this.importPost(post)
      this.progress()
    }
  }

  private async importPost(item: BundlePost): Promise<void> {
    const tallied = this.report.posts
    const subject = item.title.trim() || item.slug || item.id
    if (await this.exists('posts', item.id)) {
      this.posts.add(item.id)
      tallied.existing += 1
      return
    }
    if (!this.runtime.content.getPostType(item.type)) return this.skip(SKIP.unknownType, tallied)
    const { db, schema } = this.queries
    if (item.type === SITE_PART_TYPE) {
      if (!isSitePartSlug(item.slug)) return this.skip(SKIP.damaged, tallied)
      const [own] = await db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(and(eq(schema.posts.type, SITE_PART_TYPE), eq(schema.posts.slug, item.slug)))
      if (own) return this.skip(SKIP.partHere, tallied)
    }

    const content = this.mapContent((item.contentAst ?? { type: 'doc', content: [] }) as AstDoc)
    const meta = this.mapMeta(item.meta)
    if (content.droppedCode || meta.droppedCode) {
      this.note(subject, 'Its code was left out: only a super admin can add code.')
    }
    let parentId = item.parentId
    if (parentId && !this.posts.has(parentId) && !(await this.exists('posts', parentId))) {
      this.note(subject, 'Its parent wasn’t brought in, so it’s at the top level.')
      parentId = null
    }
    const featuredImageId = item.featuredImageId
      ? (this.media.get(item.featuredImageId) ?? null)
      : null
    if (item.featuredImageId && !featuredImageId) {
      this.note(subject, 'Its featured image wasn’t brought in.')
    }

    const checked = this.runtime.content.postSchemasFor(item.type).create.safeParse({
      type: item.type,
      slug: item.slug,
      title: item.title,
      excerpt: item.excerpt,
      contentAst: content.doc,
      status: item.status,
      featuredImageId,
      parentId,
      locale: item.locale,
      direction: item.direction,
      meta: meta.meta,
      commentsEnabled: item.commentsEnabled,
      publishedAt: item.publishedAt,
    })
    if (!checked.success) {
      this.skip(SKIP.damaged, tallied)
      this.note(subject, 'Left out: the file has it damaged or incomplete.')
      return
    }
    const input = checked.data
    const authorId =
      (item.authorId && this.users.get(item.authorId)) || this.options.fallbackAuthorId
    const termIds = [
      ...new Set(item.terms.map((id) => this.terms.get(id)).filter((id): id is string => !!id)),
    ]
    const created = item.createdAt ?? new Date()
    for (let attempt = 0; ; attempt += 1) {
      const slug =
        item.type === SITE_PART_TYPE
          ? input.slug
          : await this.freeSlug(item.type, input.parentId, input.slug)
      const post: Post = {
        id: item.id,
        type: item.type,
        slug,
        title: input.title,
        excerpt: input.excerpt,
        contentAst: input.contentAst,
        contentHtml: null,
        status: input.status,
        authorId,
        featuredImageId: input.featuredImageId,
        parentId: input.parentId,
        locale: input.locale,
        direction: input.direction,
        meta: input.meta,
        commentsEnabled: input.commentsEnabled,
        version: 1,
        publishedAt: input.publishedAt,
        createdAt: created,
        updatedAt: item.updatedAt ?? created,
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
        ])
      } catch (error) {
        const violation = constraintViolation(error)
        if (violation?.kind === 'unique' && violation.target.includes('slug') && attempt < 2) {
          continue
        }
        throw error
      }
      if (slug !== input.slug) {
        this.note(
          subject,
          `Its address ends in “${slug}” rather than “${input.slug}”, which something here already has.`,
        )
      }
      this.posts.add(post.id)
      tallied.imported += 1
      return
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Comments and old addresses
  // -----------------------------------------------------------------------------------------------

  /** Oldest first, so replies come after what they answer. */
  private async importComments(raw: readonly unknown[]): Promise<void> {
    const tallied = this.report.comments
    const comments: z.output<typeof commentSchema>[] = []
    for (const item of raw) {
      const parsed = commentSchema.safeParse(item)
      if (parsed.success) comments.push(parsed.data)
      else this.skip(SKIP.damaged, tallied)
    }
    comments.sort(
      (a, b) =>
        (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id),
    )
    const { schema } = this.queries
    const here = new Set<string>()
    for (const comment of comments) {
      if (await this.exists('comments', comment.id)) {
        here.add(comment.id)
        tallied.existing += 1
        continue
      }
      if (!this.posts.has(comment.postId) && !(await this.exists('posts', comment.postId))) {
        this.skip(SKIP.noPost, tallied)
        continue
      }
      const parentId =
        comment.parentId &&
        (here.has(comment.parentId) || (await this.exists('comments', comment.parentId)))
          ? comment.parentId
          : null
      const created = comment.createdAt ?? new Date()
      await this.write((tx) => [
        tx.insert(schema.comments).values({
          id: comment.id,
          postId: comment.postId,
          parentId,
          authorId: comment.authorId ? (this.users.get(comment.authorId) ?? null) : null,
          authorName: comment.authorName,
          authorEmail: comment.authorEmail,
          authorUrl: comment.authorUrl,
          content: comment.content,
          status: comment.status,
          createdAt: created,
          updatedAt: created,
        }),
      ])
      here.add(comment.id)
      tallied.imported += 1
    }
    if (tallied.imported > 0) this.progress()
  }

  private async importRedirect(raw: unknown): Promise<void> {
    const parsed = redirectSchema.safeParse(raw)
    if (!parsed.success) return this.skip(SKIP.damaged)
    const redirect = parsed.data
    const targetId =
      redirect.targetKind === 'post'
        ? this.posts.has(redirect.targetId) || (await this.exists('posts', redirect.targetId))
          ? redirect.targetId
          : null
        : redirect.targetKind === 'term'
          ? (this.terms.get(redirect.targetId) ?? null)
          : redirect.targetKind === 'author'
            ? (this.users.get(redirect.targetId) ?? null)
            : (this.media.get(redirect.targetId) ?? null)
    if (!targetId) return this.skip(SKIP.redirectTarget)
    const { schema } = this.queries
    const result = await this.queries.db
      .insert(schema.redirects)
      .values({
        path: redirect.path,
        targetKind: redirect.targetKind,
        targetId,
        source: this.report.source,
      })
      .onConflictDoNothing()
      .returning({ path: schema.redirects.path })
    if (result.length === 0) return this.skip(SKIP.redirectHere)
    this.wroteAnything = true
    this.report.redirects += 1
  }

  // -----------------------------------------------------------------------------------------------
  // Settings
  // -----------------------------------------------------------------------------------------------

  /**
   * The old site's settings, each checked as if it were saved here. The site's address stays this
   * one's, a home or posts page that didn't come across is left unset, and the site's CSS needs a
   * super admin, as it does when it's typed in.
   */
  private async importSettings(raw: Record<string, unknown>): Promise<void> {
    const { db, schema } = this.queries
    const current = new Map(
      (
        await db
          .select({ key: schema.settings.key, value: schema.settings.value })
          .from(schema.settings)
          .where(inArray(schema.settings.key, [...BUNDLED_SETTINGS]))
      ).map((row) => [row.key, row.value]),
    )
    const writes: { key: SettingsKey; value: unknown }[] = []
    for (const key of BUNDLED_SETTINGS) {
      if (!(key in raw)) continue
      const parsed = settingsSchemas[key].safeParse(raw[key])
      if (!parsed.success) {
        this.note(null, `The file’s “${key}” setting is damaged, so this site’s is kept.`)
        continue
      }
      let value: unknown = parsed.data
      if (key === 'site.general') {
        const here = settingsSchemas['site.general'].safeParse(current.get(key))
        const url = here.success ? here.data.url : null
        if (url) value = { ...(value as Record<string, unknown>), url }
      } else if (key === 'site.reading') {
        const reading = value as { homePage: string | null; postsPage: string | null }
        const page = async (id: string | null) => {
          if (!id) return null
          const [row] = await db
            .select({ id: schema.posts.id })
            .from(schema.posts)
            .where(and(eq(schema.posts.id, id), eq(schema.posts.type, 'page')))
          return row ? id : null
        }
        value = { homePage: await page(reading.homePage), postsPage: await page(reading.postsPage) }
      } else if (key === 'site.css') {
        const css = (value as { css: string }).css
        if (css.trim() !== '' && !this.canWriteCode) {
          this.note(null, 'The site’s CSS was left out: only a super admin can add code.')
          continue
        }
      } else if (key === 'nav.menus') {
        this.report.menus.imported += Object.keys(value as Record<string, unknown>).length
      } else if (key === 'theme.active') {
        this.noteOnce(
          'The site uses the old site’s theme and look. If this site doesn’t have that theme, it shows its default one until you choose another in Settings › Appearance.',
        )
      }
      writes.push({ key, value })
    }
    for (const { key, value } of writes) {
      await db
        .insert(schema.settings)
        .values({ key, value, autoload: AUTOLOADED.has(key) })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value, updatedAt: new Date() },
        })
      this.report.settings.push(key)
    }
    if (writes.length > 0) {
      this.wroteAnything = true
      await invalidate(this.runtime.handle, [cacheTags.settings, cacheTags.site])
    }
  }
}

const AUTOLOADED = new Set<string>(autoloadSettingsKeys)

/** Brings a site export in. Throws `SiteImportError` for a file that isn't one. */
export async function importSite(
  runtime: Runtime,
  bundle: unknown,
  options: SiteImportOptions,
): Promise<ImportReport> {
  const { db, schema } = commonQueries(runtime.handle)
  const [actor] = await db
    .select({ id: schema.users.id, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.id, options.fallbackAuthorId))
  if (!actor) throw new SiteImportError('The person to credit posts to doesn’t exist.')
  return new SiteImport(runtime, options, actor).run(bundle)
}

/** Reads an uploaded export, which must be JSON. */
export function parseSiteBundle(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new SiteImportError(
      'This file can’t be read as a site export. Choose the .json file the old site exported.',
    )
  }
}
