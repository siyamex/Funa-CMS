import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLibsqlDatabase } from '@funa-cms/db/adapters/libsql'
import { commonQueries } from '@funa-cms/db/common'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { seedDatabase } from '@funa-cms/db/seed'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { type NavItem, newId, settingsDefaults } from '@funa-cms/shared'
import { WxrError } from '@funa-cms/wxr-import'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { tagVersions } from '../src/cache/tags'
import { filenameFromUrl, MediaFetchError, type MediaFetcher } from '../src/import/media-download'
import {
  type ImportReport,
  type ImportSource,
  importWxr,
  WxrImportError,
  type WxrImportOptions,
} from '../src/import/wxr'
import { createSharpProcessor } from '../src/media/sharp'
import { createLocalStorage } from '../src/media/storage-local'
import { MAX_THREAD_DEPTH } from '../src/services/comments'
import { MAX_IMAGE_PIXELS } from '../src/services/media'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer, testEnv } from './helpers'
import { testPng } from './images'

const FIXTURE = new URL('../../../packages/wxr-import/test/fixtures/export.xml', import.meta.url)
const fixture = () => Bun.file(FIXTURE).text()
const HARBOUR = 'https://old.example.com/wp-content/uploads/2025/03/harbour.jpg'

// -------------------------------------------------------------------------------------------------
// Small exports, written as blogging platforms write them
// -------------------------------------------------------------------------------------------------

const cdata = (value: string) => `<![CDATA[${value}]]>`

interface CommentFields {
  id: number
  author?: string
  email?: string
  url?: string
  content?: string
  approved?: string
  type?: string
  parent?: number
  userId?: number
  date?: string
}

interface ItemFields {
  id: number
  title?: string
  type?: string
  status?: string
  name?: string
  parent?: number
  /** UTC. Null writes the old site's empty date. */
  date?: string | null
  local?: string
  creator?: string
  content?: string
  excerpt?: string
  password?: string
  commentStatus?: string
  menuOrder?: number
  link?: string
  sticky?: boolean
  terms?: [domain: string, nicename: string, name: string][]
  attachmentUrl?: string
  meta?: Record<string, string>
  comments?: CommentFields[]
}

function commentXml(comment: CommentFields): string {
  return `<wp:comment>
<wp:comment_id>${comment.id}</wp:comment_id>
<wp:comment_author>${cdata(comment.author ?? 'Reader')}</wp:comment_author>
<wp:comment_author_email>${cdata(comment.email ?? 'reader@example.com')}</wp:comment_author_email>
<wp:comment_author_url>${comment.url ?? ''}</wp:comment_author_url>
<wp:comment_author_IP>${cdata('192.0.2.1')}</wp:comment_author_IP>
<wp:comment_date>${cdata(comment.date ?? '2024-05-02 10:00:00')}</wp:comment_date>
<wp:comment_date_gmt>${cdata(comment.date ?? '2024-05-02 10:00:00')}</wp:comment_date_gmt>
<wp:comment_content>${cdata(comment.content ?? `Comment ${comment.id}`)}</wp:comment_content>
<wp:comment_approved>${cdata(comment.approved ?? '1')}</wp:comment_approved>
<wp:comment_type>${cdata(comment.type ?? 'comment')}</wp:comment_type>
<wp:comment_parent>${comment.parent ?? 0}</wp:comment_parent>
<wp:comment_user_id>${comment.userId ?? 0}</wp:comment_user_id>
</wp:comment>`
}

function itemXml(item: ItemFields): string {
  const gmt = item.date === null ? '0000-00-00 00:00:00' : (item.date ?? '2024-05-01 10:00:00')
  const terms = (item.terms ?? [])
    .map(
      ([domain, nicename, name]) =>
        `<category domain="${domain}" nicename="${nicename}">${cdata(name)}</category>`,
    )
    .join('\n')
  const meta = Object.entries(item.meta ?? {})
    .map(
      ([key, value]) =>
        `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`,
    )
    .join('\n')
  return `<item>
<title>${cdata(item.title ?? `Item ${item.id}`)}</title>
<link>${item.link ?? ''}</link>
<dc:creator>${cdata(item.creator ?? 'admin')}</dc:creator>
<content:encoded>${cdata(item.content ?? '<p>Body</p>')}</content:encoded>
<excerpt:encoded>${cdata(item.excerpt ?? '')}</excerpt:encoded>
<wp:post_id>${item.id}</wp:post_id>
<wp:post_date>${cdata(item.local ?? gmt)}</wp:post_date>
<wp:post_date_gmt>${cdata(gmt)}</wp:post_date_gmt>
<wp:post_modified_gmt>${cdata(item.date ?? '2024-05-01 10:00:00')}</wp:post_modified_gmt>
<wp:comment_status>${cdata(item.commentStatus ?? 'open')}</wp:comment_status>
<wp:post_name>${cdata(item.name ?? '')}</wp:post_name>
<wp:status>${cdata(item.status ?? 'publish')}</wp:status>
<wp:post_parent>${item.parent ?? 0}</wp:post_parent>
<wp:menu_order>${item.menuOrder ?? 0}</wp:menu_order>
<wp:post_type>${cdata(item.type ?? 'post')}</wp:post_type>
<wp:post_password>${cdata(item.password ?? '')}</wp:post_password>
<wp:is_sticky>${item.sticky ? 1 : 0}</wp:is_sticky>
${item.attachmentUrl ? `<wp:attachment_url>${cdata(item.attachmentUrl)}</wp:attachment_url>` : ''}
${terms}
${meta}
${(item.comments ?? []).map(commentXml).join('\n')}
</item>`
}

const authorXml = (id: number, login: string, email: string, name = login) =>
  `<wp:author><wp:author_id>${id}</wp:author_id><wp:author_login>${cdata(login)}</wp:author_login><wp:author_email>${cdata(email)}</wp:author_email><wp:author_display_name>${cdata(name)}</wp:author_display_name></wp:author>`

const termXml = (id: number, taxonomy: string, slug: string, name: string, parent = '') =>
  `<wp:term><wp:term_id>${id}</wp:term_id><wp:term_taxonomy>${cdata(taxonomy)}</wp:term_taxonomy><wp:term_slug>${cdata(slug)}</wp:term_slug><wp:term_parent>${cdata(parent)}</wp:term_parent><wp:term_name>${cdata(name)}</wp:term_name></wp:term>`

const categoryXml = (id: number, slug: string, name: string, parent = '') =>
  `<wp:category><wp:term_id>${id}</wp:term_id><wp:category_nicename>${cdata(slug)}</wp:category_nicename><wp:category_parent>${cdata(parent)}</wp:category_parent><wp:cat_name>${cdata(name)}</wp:cat_name></wp:category>`

/** A menu item, as exports have one. */
function menuItemXml(fields: {
  id: number
  menu: string
  order: number
  kind: 'post_type' | 'taxonomy' | 'custom' | 'post_type_archive'
  objectId?: number
  object?: string
  url?: string
  parent?: number
  title?: string
  status?: string
  newTab?: boolean
}): string {
  return itemXml({
    id: fields.id,
    type: 'nav_menu_item',
    title: fields.title ?? '',
    status: fields.status ?? 'publish',
    menuOrder: fields.order,
    content: ' ',
    terms: [['nav_menu', fields.menu, fields.menu]],
    meta: {
      _menu_item_type: fields.kind,
      _menu_item_menu_item_parent: String(fields.parent ?? 0),
      _menu_item_object_id: String(fields.objectId ?? fields.id),
      _menu_item_object: fields.object ?? (fields.kind === 'custom' ? 'custom' : 'page'),
      _menu_item_url: fields.url ?? '',
      _menu_item_target: fields.newTab ? '_blank' : '',
    },
  })
}

function wxr(
  base: string,
  records: readonly string[],
  channel: { title?: string; description?: string; language?: string } = {},
): string {
  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://example.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:wp="http://example.org/export/1.2/">
<channel>
<title>${channel.title ?? 'An old site'}</title>
<link>${base}</link>
<description>${channel.description ?? ''}</description>
<language>${channel.language ?? 'en-US'}</language>
<wp:wxr_version>1.2</wp:wxr_version>
<wp:base_site_url>${base}</wp:base_site_url>
<wp:base_blog_url>${base}</wp:base_blog_url>
${authorXml(1, 'admin', 'admin@wp.example', 'The Admin')}
${records.join('\n')}
</channel>
</rss>`
}

const messages = (report: ImportReport) => report.notes.map((note) => note.message)

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let adaId = ''
  let sites = 0
  let mediaDir = ''
  /** The old site's files, as a stand-in web: an address and what it answers. */
  const web = new Map<string, Uint8Array<ArrayBuffer>>()
  const fetched: string[] = []
  const fakeWeb: MediaFetcher = async (url) => {
    fetched.push(url)
    const body = web.get(url)
    if (!body) throw new MediaFetchError('The old site answered 404 for it.')
    return { bytes: body.slice(), filename: filenameFromUrl(url) }
  }
  const tag = newId().slice(-6).toLowerCase()
  /** A fresh old-site address per export, so each test's import records stand alone. */
  const newSite = () => {
    sites += 1
    return `https://site-${sites}-${tag}.example`
  }

  const run = (source: ImportSource, options: Partial<WxrImportOptions> = {}) =>
    importWxr(server.runtime, source, {
      fallbackAuthorId: adaId,
      mediaFetcher: () => fakeWeb,
      ...options,
    })

  const mediaRow = async (id: string | null | undefined) => {
    const { db, schema } = queries()
    const [row] = await db
      .select()
      .from(schema.media)
      .where(eq(schema.media.id, id ?? ''))
    return row
  }

  /** Every image node in a document, in order. */
  const imagesIn = (doc: { content?: unknown[] }): Record<string, unknown>[] => {
    const found: Record<string, unknown>[] = []
    const visit = (nodes: unknown[] | undefined) => {
      for (const node of (nodes ?? []) as {
        type: string
        attrs?: Record<string, unknown>
        content?: unknown[]
      }[]) {
        if (node.type === 'image') found.push(node.attrs ?? {})
        visit(node.content)
      }
    }
    visit(doc.content)
    return found
  }

  const queries = () => commonQueries(server.handle)

  /** The posts an import brought in, by their old ids. */
  const importedPosts = async (base: string) => {
    const { db, schema } = queries()
    const rows = await db
      .select({ wpId: schema.importRecords.sourceId, post: schema.posts })
      .from(schema.importRecords)
      .innerJoin(schema.posts, eq(schema.posts.id, schema.importRecords.targetId))
      .where(
        and(eq(schema.importRecords.source, `wxr:${base}`), eq(schema.importRecords.kind, 'post')),
      )
    return new Map(rows.map((row) => [Number(row.wpId), row.post]))
  }

  const commentsOf = async (postId: string) => {
    const { db, schema } = queries()
    return db
      .select()
      .from(schema.comments)
      .where(eq(schema.comments.postId, postId))
      .orderBy(asc(schema.comments.createdAt))
  }

  const termsOf = async (postId: string) => {
    const { db, schema } = queries()
    return db
      .select({ slug: schema.terms.slug, taxonomy: schema.taxonomies.slug })
      .from(schema.termRelationships)
      .innerJoin(schema.terms, eq(schema.terms.id, schema.termRelationships.termId))
      .innerJoin(schema.taxonomies, eq(schema.taxonomies.id, schema.terms.taxonomyId))
      .where(eq(schema.termRelationships.postId, postId))
      .orderBy(asc(schema.termRelationships.sortOrder))
  }

  const setting = async (key: string) => {
    const { db, schema } = queries()
    const [row] = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, key))
    return row?.value
  }

  const writeSetting = async (key: string, value: unknown) => {
    const { db, schema } = queries()
    await db
      .insert(schema.settings)
      .values({ key, value, autoload: true })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
  }

  const sitePage = async (path: string) => {
    const response = await server.request(`/api/site/page?${new URLSearchParams({ path })}`)
    expect(response.status).toBe(200)
    return (await response.json()) as SitePage
  }

  beforeAll(async () => {
    mediaDir = mkdtempSync(join(tmpdir(), 'of import media '))
    server = await startTestServer(
      name,
      { MEDIA_MAX_UPLOAD_MB: '1' },
      {
        site: {
          render: async (request) => {
            const { pathname } = new URL(request.url)
            if (pathname === '/') return new Response('The home page')
            if (pathname === '/exists') return new Response('A page of the website')
            return new Response('Not found', { status: 404 })
          },
        },
        media: {
          storage: createLocalStorage(mediaDir),
          images: createSharpProcessor({ maxPixels: MAX_IMAGE_PIXELS }),
        },
      },
    )
    await server.setUp()
    web.set(HARBOUR, await testPng(1600, 1000))
    const { db, schema } = commonQueries(server.handle)
    const [ada] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, ADMIN.email))
    adaId = ada?.id ?? ''
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await removeDir(mediaDir)
  })

  // -----------------------------------------------------------------------------------------------

  describe('the sample export', () => {
    const base = 'https://old.example.com'
    let report: ImportReport
    let siteTagBefore = 0

    beforeAll(async () => {
      siteTagBefore = (await tagVersions(server.handle, ['site']))['site'] ?? 0
      report = await run(await fixture())
    }, 60_000)

    test('brings in people, terms, posts, comments, a menu and the site’s details', async () => {
      expect(report.source).toBe('wxr:https://old.example.com')
      expect(report.users).toEqual({ imported: 2, existing: 0, skipped: 0 })
      // Travel, Ferries, Boats and Jazz are new. Uncategorized was made when the site was set up.
      expect(report.terms).toEqual({ imported: 4, existing: 1, skipped: 0 })
      expect(report.posts).toEqual({ imported: 4, existing: 0, skipped: 0 })
      expect(report.comments).toEqual({ imported: 3, existing: 0, skipped: 1 })
      expect(report.media).toEqual({ imported: 1, existing: 0, skipped: 0 })
      expect(report.menus).toEqual({ imported: 1, existing: 0, skipped: 0 })
      expect(report.settings.sort()).toEqual(['locale', 'tagline', 'title'])
      expect(report.skipped).toEqual({ 'Pingbacks and trackbacks': 1 })
      expect(await setting('site.general')).toMatchObject({
        title: 'Field Notes',
        tagline: 'Small things, written down',
        locale: 'en-US',
        direction: 'ltr',
      })
      // Every cached page is stale once an import has written anything.
      expect((await tagVersions(server.handle, ['site']))['site']).toBe(siteTagBefore + 1)
    })

    test('posts keep their author, dates, status, terms and history', async () => {
      const posts = await importedPosts(base)
      const post = posts.get(21)
      const { db, schema } = queries()
      const [jo] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, 'jo@old.example.com'))
      expect(jo).toMatchObject({ name: 'Jo Writer', role: 'author' })
      expect(post).toMatchObject({
        type: 'post',
        slug: 'crossing-the-strait',
        title: 'Crossing the strait',
        excerpt: 'Boats, mostly.',
        status: 'published',
        authorId: jo?.id,
        parentId: null,
        commentsEnabled: true,
        version: 1,
        publishedAt: new Date('2025-03-15T10:30:00Z'),
        createdAt: new Date('2025-03-15T10:30:00Z'),
        updatedAt: new Date('2025-03-16T08:00:00Z'),
      })
      expect(post?.contentHtml).toContain('<strong>dawn</strong>')

      // The harbour photo came into the library, with what the old site knew about it.
      const photo = await mediaRow(post?.featuredImageId)
      expect(photo).toMatchObject({
        filename: 'harbour.jpg',
        mimeType: 'image/png',
        width: 1600,
        height: 1000,
        altText: 'The harbour',
        caption: 'A long caption',
        createdAt: new Date('2025-03-15T10:00:00Z'),
      })
      expect(photo?.variants.length).toBeGreaterThan(0)
      // The content used a resized copy, which leads to the same file.
      expect(imagesIn(post?.contentAst ?? {})).toEqual([
        { src: photo?.url, alt: 'The harbour', mediaId: photo?.id },
      ])
      expect(post?.contentHtml).toContain('<picture>')
      expect(post?.contentHtml).not.toContain('old.example.com')
      expect(post?.contentHtml).toContain('<code>]]&gt;</code>')
      expect(await termsOf(post?.id ?? '')).toEqual([
        { slug: 'ferries', taxonomy: 'category' },
        { slug: 'boats', taxonomy: 'tag' },
        { slug: 'jazz', taxonomy: 'genre' },
      ])

      const [ferries] = await db.select().from(schema.terms).where(eq(schema.terms.slug, 'ferries'))
      const [travel] = await db.select().from(schema.terms).where(eq(schema.terms.slug, 'travel'))
      expect(travel).toMatchObject({ name: 'Travel & Trips', description: 'Going places' })
      expect(ferries?.parentId).toBe(travel?.id ?? 'missing')
      const [genre] = await db
        .select()
        .from(schema.taxonomies)
        .where(eq(schema.taxonomies.slug, 'genre'))
      expect(genre).toMatchObject({ name: 'Genre', hierarchical: false, postTypes: ['post'] })

      const revisions = await db
        .select()
        .from(schema.revisions)
        .where(eq(schema.revisions.postId, post?.id ?? ''))
      expect(revisions).toHaveLength(1)
      expect(revisions[0]).toMatchObject({
        version: 1,
        kind: 'snapshot',
        message: 'Imported from a WXR export',
        authorId: jo?.id,
        contentAst: post?.contentAst,
      })

      const draft = posts.get(22)
      const [admin] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, 'admin@old.example.com'))
      expect(draft).toMatchObject({
        slug: 'notes-from-the-road',
        status: 'draft',
        publishedAt: null,
        commentsEnabled: false,
        excerpt: null,
        authorId: admin?.id,
        createdAt: new Date('2025-04-01T09:00:00Z'),
      })
      expect(await termsOf(draft?.id ?? '')).toEqual([
        { slug: 'uncategorized', taxonomy: 'category' },
      ])
      // The gallery's one image that came across; the other isn't in the export.
      expect(draft?.contentHtml).not.toContain('[gallery')
      expect(imagesIn(draft?.contentAst ?? {})).toHaveLength(1)
      expect(report.notes).toContainEqual({
        subject: 'Notes from the road',
        link: 'https://old.example.com/?p=22',
        message: 'Galleries became their images, one after another.',
      })
    })

    test('pages nest under their parents, with non-Latin addresses kept', async () => {
      const posts = await importedPosts(base)
      const about = posts.get(2)
      expect(about).toMatchObject({ type: 'page', slug: 'about', parentId: null })
      expect(posts.get(3)).toMatchObject({ type: 'page', slug: 'سلام', parentId: about?.id })
    })

    test('comments keep their threads, statuses, people and times', async () => {
      const post = (await importedPosts(base)).get(21)
      const comments = await commentsOf(post?.id ?? '')
      const { db, schema } = queries()
      const [jo] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, 'jo@old.example.com'))
      expect(comments).toHaveLength(3)
      const [grace, reply, spam] = comments
      expect(grace).toMatchObject({
        parentId: null,
        authorId: null,
        authorName: 'Grace',
        authorEmail: 'grace@example.com',
        authorUrl: 'https://grace.example',
        ipAddress: '203.0.113.5',
        content: 'Lovely photos.\n\nThanks!',
        status: 'approved',
        createdAt: new Date('2025-03-15T11:00:00Z'),
      })
      expect(reply).toMatchObject({
        parentId: grace?.id,
        authorId: jo?.id,
        content: 'Thank you!',
        status: 'approved',
      })
      expect(spam).toMatchObject({ authorName: 'Cheap Pills', status: 'spam' })
    })

    test('the website shows them, with the menu in the main spot', async () => {
      const page = await sitePage('/2025/03/crossing-the-strait')
      expect(page.site.title).toBe('Field Notes')
      expect(page.route.kind).toBe('post')
      if (page.route.kind !== 'post') return
      expect(page.route.post.title).toBe('Crossing the strait')
      expect(page.route.comments?.total).toBe(2)
      expect(page.menus['primary']).toEqual([
        { label: 'About', href: '/about', openInNewTab: false, children: [] },
      ])
      const child = await sitePage(`/about/${encodeURIComponent('سلام')}`)
      expect(child.route.kind).toBe('post')
      expect(report.notes).toContainEqual({
        subject: null,
        link: null,
        message: 'The old site’s menu “Main” is the “primary” menu here.',
      })
    })

    test('people who came in can’t sign in until someone sets their password', async () => {
      const { db, schema } = queries()
      const [jo] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, 'jo@old.example.com'))
      const accounts = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.userId, jo?.id ?? ''))
      expect(accounts).toEqual([])
      const response = await server.postJson('/api/auth/sign-in/email', {
        email: 'jo@old.example.com',
        password: 'anything at all',
      })
      expect(response.status).toBe(401)
      expect(messages(report)).toContain(
        'People brought in from the export have no password, so they can’t sign in yet. Set one for each in Users.',
      )
    })

    test('running it again brings in only what’s missing, and keeps changes made since', async () => {
      const { db, schema } = queries()
      const posts = await importedPosts(base)
      const post = posts.get(21)
      await db
        .update(schema.posts)
        .set({ title: 'Renamed here' })
        .where(eq(schema.posts.id, post?.id ?? ''))
      const spam = (await commentsOf(post?.id ?? '')).find((comment) => comment.status === 'spam')
      await db.delete(schema.comments).where(eq(schema.comments.id, spam?.id ?? ''))
      const countRows = async () => ({
        posts: (await db.select({ id: schema.posts.id }).from(schema.posts)).length,
        users: (await db.select({ id: schema.users.id }).from(schema.users)).length,
        terms: (await db.select({ id: schema.terms.id }).from(schema.terms)).length,
      })
      const before = await countRows()

      const again = await run(await fixture())
      expect(again.users).toEqual({ imported: 0, existing: 2, skipped: 0 })
      // Uncategorized is named only by a post that's already here, and that post is left alone.
      expect(again.terms).toEqual({ imported: 0, existing: 4, skipped: 0 })
      expect(again.posts).toEqual({ imported: 0, existing: 4, skipped: 0 })
      expect(again.media).toEqual({ imported: 0, existing: 1, skipped: 0 })
      // The deleted comment comes back, as it would with other importers.
      expect(again.comments).toEqual({ imported: 1, existing: 2, skipped: 1 })
      expect(again.menus).toEqual({ imported: 0, existing: 1, skipped: 0 })
      expect(again.settings).toEqual([])
      expect(await countRows()).toEqual(before)
      expect((await importedPosts(base)).get(21)?.title).toBe('Renamed here')
      expect(await commentsOf(post?.id ?? '')).toHaveLength(3)
      expect((await setting('nav.menus')) as Record<string, NavItem[]>).toMatchObject({
        primary: [{ label: 'About' }],
      })
    })

    test('a deleted post comes back on the next run, with its comments', async () => {
      const { db, schema } = queries()
      const post = (await importedPosts(base)).get(21)
      await db.delete(schema.posts).where(eq(schema.posts.id, post?.id ?? ''))
      const again = await run(await fixture())
      expect(again.posts).toEqual({ imported: 1, existing: 3, skipped: 0 })
      expect(again.comments).toEqual({ imported: 3, existing: 0, skipped: 1 })
      const back = (await importedPosts(base)).get(21)
      expect(back?.id).not.toBe(post?.id)
      expect(back?.slug).toBe('crossing-the-strait')
      expect(await commentsOf(back?.id ?? '')).toHaveLength(3)
    })

    test('old addresses lead to where things are now', async () => {
      expect(report.redirects).toBeGreaterThan(10)
      const posts = await importedPosts(base)
      const { db, schema } = queries()
      const [jo] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, 'jo@old.example.com'))
      const photo = await mediaRow(posts.get(21)?.featuredImageId)
      const arabic = `/about/${encodeURIComponent('سلام')}`
      const cases: [string, string][] = [
        ['/2025/03/15/crossing-the-strait/', '/2025/03/crossing-the-strait'],
        // Whatever comes after the address that isn't the old address itself is kept.
        [
          '/2025/03/15/crossing-the-strait/?utm_source=mail',
          '/2025/03/crossing-the-strait?utm_source=mail',
        ],
        ['/?p=21', '/2025/03/crossing-the-strait'],
        ['/?page_id=2', '/about'],
        ['/about/', '/about'],
        // The same address, however it's written.
        ['/%61bout/', '/about'],
        ['/ABOUT', '/about'],
        ['/about/%d8%b3%d9%84%d8%a7%d9%85/', arabic],
        ['/category/travel/ferries/', '/category/ferries'],
        ['/category/travel/ferries/feed/', '/category/ferries/feed'],
        ['/category/travel/page/2/', '/category/travel/page/2'],
        ['/?cat=4', '/category/ferries'],
        ['/?tag=boats', '/tag/boats'],
        ['/?genre=jazz', '/genre/jazz'],
        ['/author/jo/', `/author/${jo?.id}`],
        ['/?author=2', `/author/${jo?.id}`],
        [
          '/2025/03/15/crossing-the-strait/harbour/',
          photo?.url.replace('http://localhost:3000', '') ?? '',
        ],
        ['/?attachment_id=10', photo?.url.replace('http://localhost:3000', '') ?? ''],
        // A resized copy of a file leads to the file.
        [
          '/wp-content/uploads/2025/03/harbour-1024x683.jpg',
          photo?.url.replace('http://localhost:3000', '') ?? '',
        ],
      ]
      for (const [from, to] of cases) {
        const response = await server.request(from, { redirect: 'manual' })
        expect({ from, status: response.status, to: response.headers.get('location') }).toEqual({
          from,
          status: 301,
          to,
        })
      }
      // A draft has no public address yet, so its old one leads nowhere.
      expect((await server.request('/?p=22', { redirect: 'manual' })).status).not.toBe(301)
      expect((await server.request('/never-was/', { redirect: 'manual' })).status).toBe(404)
      // Where the old address already is the new one, nothing loops: the page is simply missing.
      expect((await server.request('/tag/boats', { redirect: 'manual' })).status).toBe(404)
    })

    test('a redirect follows its post to a new address', async () => {
      const { db, schema } = queries()
      const post = (await importedPosts(base)).get(2)
      await db
        .update(schema.posts)
        .set({ slug: 'about-us' })
        .where(eq(schema.posts.id, post?.id ?? ''))
      try {
        const response = await server.request('/?page_id=2', { redirect: 'manual' })
        expect(response.headers.get('location')).toBe('/about-us')
      } finally {
        await db
          .update(schema.posts)
          .set({ slug: 'about' })
          .where(eq(schema.posts.id, post?.id ?? ''))
      }
    })

    test('pages the website has are never redirected, and a query address beats the home page', async () => {
      const { db, schema } = queries()
      const post = (await importedPosts(base)).get(21)
      await db
        .insert(schema.redirects)
        .values({ path: '/exists', targetKind: 'post', targetId: post?.id ?? '' })
        .onConflictDoNothing()
      const exists = await server.request('/exists', { redirect: 'manual' })
      expect(exists.status).toBe(200)
      expect(await exists.text()).toBe('A page of the website')
      // The website would show its home page for this, which isn't what the old link meant.
      const query = await server.request('/?p=21', { redirect: 'manual' })
      expect(query.status).toBe(301)
      const home = await server.request('/?utm_source=x', { redirect: 'manual' })
      expect(home.status).toBe(200)
    })

    test('reads a stream of bytes as well as text', async () => {
      const bytes = new TextEncoder().encode(await fixture())
      const stream = () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            // Splits inside a multi-byte character too.
            for (let start = 0; start < bytes.length; start += 7) {
              controller.enqueue(bytes.slice(start, start + 7))
            }
            controller.close()
          },
        })
      // Read twice, so it's given as a way to open the stream.
      const again = await run(() => stream())
      expect(again.posts).toEqual({ imported: 0, existing: 4, skipped: 0 })
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('pages and addresses', () => {
    test('children arrive before their parents and still nest, whatever the order', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({ id: 102, type: 'page', name: 'grandchild', parent: 101 }),
          itemXml({ id: 101, type: 'page', name: 'child', parent: 100 }),
          itemXml({ id: 103, type: 'page', name: 'team', parent: 100 }),
          itemXml({ id: 104, type: 'page', name: 'team', parent: 105 }),
          itemXml({ id: 100, type: 'page', name: `parent-${tag}` }),
          itemXml({ id: 105, type: 'page', name: `other-${tag}` }),
          itemXml({ id: 106, type: 'page', name: `orphan-${tag}`, parent: 999, title: 'Orphan' }),
        ]),
      )
      expect(report.posts.imported).toBe(7)
      const posts = await importedPosts(base)
      expect(posts.get(101)?.parentId).toBe(posts.get(100)?.id ?? 'missing')
      expect(posts.get(102)?.parentId).toBe(posts.get(101)?.id ?? 'missing')
      // The same slug under two parents is two different addresses.
      expect(posts.get(103)).toMatchObject({ slug: 'team', parentId: posts.get(100)?.id })
      expect(posts.get(104)).toMatchObject({ slug: 'team', parentId: posts.get(105)?.id })
      expect(posts.get(106)).toMatchObject({ slug: `orphan-${tag}`, parentId: null })
      expect(report.notes).toContainEqual({
        subject: 'Orphan',
        link: null,
        message: 'Its parent wasn’t imported, so it’s at the top level.',
      })
    })

    test('only the old site’s own addresses redirect', async () => {
      const base = newSite()
      await run(
        wxr(base, [
          itemXml({ id: 1, name: `own-${tag}`, link: `${base}/own-${tag}/` }),
          itemXml({
            id: 2,
            name: `elsewhere-${tag}`,
            link: `https://elsewhere.example/away-${tag}/`,
          }),
        ]),
      )
      expect((await server.request(`/own-${tag}/`, { redirect: 'manual' })).status).toBe(301)
      expect((await server.request(`/away-${tag}/`, { redirect: 'manual' })).status).toBe(404)
    })

    test('a parent from an earlier run is found again', async () => {
      const base = newSite()
      await run(wxr(base, [itemXml({ id: 1, type: 'page', name: `first-${tag}` })]))
      await run(wxr(base, [itemXml({ id: 2, type: 'page', name: 'later', parent: 1 })]))
      const posts = await importedPosts(base)
      expect(posts.get(2)?.parentId).toBe(posts.get(1)?.id ?? 'missing')
    })

    test('a page’s parent must be a page', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, type: 'post', name: `a-post-${tag}` }),
          itemXml({ id: 2, type: 'page', name: `a-page-${tag}`, parent: 1, title: 'Misplaced' }),
        ]),
      )
      expect((await importedPosts(base)).get(2)?.parentId).toBeNull()
      expect(messages(report)).toContain(
        'Its parent is a different kind of item, so it’s at the top level.',
      )
    })

    test('addresses something already has get a number on the end', async () => {
      const base = newSite()
      const { db, schema } = queries()
      const slug = `taken-${tag}`
      await db.insert(schema.posts).values({
        type: 'post',
        slug,
        title: 'Already here',
        authorId: adaId,
        status: 'draft',
      })
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, name: slug, title: 'Wants the address' }),
          itemXml({ id: 2, name: slug }),
          itemXml({ id: 3, type: 'page', name: 'category', title: 'Category page' }),
          itemXml({ id: 4, name: '', title: '', content: '<p>No name at all</p>' }),
          itemXml({ id: 5, name: `snake_case_${tag}` }),
          itemXml({ id: 6, name: '', title: `Title Only ${tag.toUpperCase()}!` }),
        ]),
      )
      const posts = await importedPosts(base)
      expect(posts.get(1)?.slug).toBe(`${slug}-2`)
      expect(posts.get(2)?.slug).toBe(`${slug}-3`)
      // /category lists categories, so a page there could never be reached.
      expect(posts.get(3)?.slug).toBe('category-2')
      expect(posts.get(4)?.slug).toBe('post-4')
      expect(posts.get(5)?.slug).toBe(`snake-case-${tag}`)
      expect(posts.get(6)?.slug).toBe(`title-only-${tag}`)
      expect(report.notes).toContainEqual({
        subject: 'Wants the address',
        link: null,
        message: `Its address ends in “${slug}-2” rather than “${slug}”, which something here already has.`,
      })
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('statuses and dates', () => {
    test('come across as the old site meant them', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, status: 'private', title: 'Private' }),
          itemXml({ id: 2, status: 'publish', password: 'secret', title: 'Locked' }),
          itemXml({ id: 3, status: 'future', date: '2099-01-01 08:00:00' }),
          itemXml({ id: 4, status: 'future', date: '2020-01-01 08:00:00' }),
          itemXml({ id: 5, status: 'pending' }),
          itemXml({
            id: 6,
            status: 'publish',
            date: null,
            local: '2023-07-04 12:00:00',
            title: 'Local',
          }),
          itemXml({ id: 7, status: 'wc-pending', title: 'Odd' }),
          itemXml({ id: 8, status: 'draft', date: null, local: '0000-00-00 00:00:00' }),
        ]),
      )
      const posts = await importedPosts(base)
      expect(posts.get(1)).toMatchObject({ status: 'draft', publishedAt: null })
      expect(posts.get(2)).toMatchObject({ status: 'draft', publishedAt: null })
      expect(posts.get(3)).toMatchObject({
        status: 'scheduled',
        publishedAt: new Date('2099-01-01T08:00:00Z'),
      })
      expect(posts.get(4)).toMatchObject({
        status: 'published',
        publishedAt: new Date('2020-01-01T08:00:00Z'),
      })
      expect(posts.get(5)).toMatchObject({ status: 'pending', publishedAt: null })
      expect(posts.get(6)).toMatchObject({
        status: 'published',
        publishedAt: new Date('2023-07-04T12:00:00Z'),
      })
      expect(posts.get(7)).toMatchObject({ status: 'draft' })
      expect(posts.get(8)?.status).toBe('draft')
      const notes = messages(report)
      expect(notes).toContain(
        'It was private on the old site. There are no private posts here, so it’s a draft, which only people who can edit see.',
      )
      expect(notes).toContain(
        'It was protected by a password on the old site. There are no passwords for posts here, so it’s a draft, until it can be public.',
      )
      expect(notes).toContain(
        'The old site didn’t record its time in UTC, so its local time was taken as UTC.',
      )
      expect(notes).toContain('Its old status “wc-pending” has no match here, so it’s a draft.')
    })

    test('leaves out what isn’t content, and says what it left out', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, status: 'trash' }),
          itemXml({ id: 2, status: 'auto-draft' }),
          itemXml({ id: 3, type: 'revision', status: 'inherit' }),
          itemXml({ id: 4, type: 'product' }),
          itemXml({ id: 5, type: 'product' }),
          itemXml({ id: 6, type: 'wp_global_styles' }),
          itemXml({ id: 7, type: 'attachment', status: 'inherit' }),
          itemXml({ id: 8, sticky: true }),
        ]),
      )
      expect(report.posts).toEqual({ imported: 1, existing: 0, skipped: 6 })
      expect(report.skipped).toEqual({
        'Posts in the trash': 1,
        'Drafts the old site started on its own and nobody wrote': 1,
        'Earlier revisions, which the export keeps as separate items': 1,
        'Items of type “product”, which isn’t set up here': 2,
        'The old site’s own templates, styles and settings': 1,
        'Files that couldn’t be brought in': 1,
      })
      expect(messages(report)).toContain('Not brought in: the export has no address for its file.')
      expect(messages(report)).toContain(
        'Some posts were sticky on the old site. There’s no sticky option here yet.',
      )
    })

    test('search titles and descriptions from Yoast and Rank Math, but not their templates', async () => {
      const base = newSite()
      await run(
        wxr(base, [
          itemXml({
            id: 1,
            meta: {
              _yoast_wpseo_title: 'A better title',
              _yoast_wpseo_metadesc: 'What it’s about &amp; why',
              '_yoast_wpseo_meta-robots-noindex': '1',
            },
          }),
          itemXml({
            id: 2,
            meta: { rank_math_title: '%title% %sep% %sitename%', rank_math_description: 'Plain' },
          }),
          itemXml({ id: 3, meta: { _yoast_wpseo_title: '%%title%% %%sep%%' } }),
        ]),
      )
      const posts = await importedPosts(base)
      expect(posts.get(1)?.meta).toEqual({
        seo: { title: 'A better title', description: 'What it’s about & why', noIndex: true },
      })
      expect(posts.get(2)?.meta).toEqual({ seo: { description: 'Plain' } })
      expect(posts.get(3)?.meta).toEqual({})
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('people', () => {
    test('match accounts by email, and get the chosen role and a stand-in address', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          authorXml(2, 'ada', ADMIN.email.toUpperCase(), 'Ada on the old site'),
          authorXml(3, 'noemail', '', 'No Email'),
          authorXml(4, `editor-${tag}`, `editor-${tag}@wp.example`, 'Eddie'),
          itemXml({ id: 1, creator: 'ada', title: 'By Ada' }),
          itemXml({ id: 2, creator: 'ghost', title: 'By nobody known' }),
        ]),
        { role: 'editor' },
      )
      const { db, schema } = queries()
      const [ada] = await db.select().from(schema.users).where(eq(schema.users.id, adaId))
      // Ada's own account is left exactly as it was.
      expect(ada).toMatchObject({ name: ADMIN.name, role: 'super_admin' })
      const [eddie] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, `editor-${tag}@wp.example`))
      expect(eddie).toMatchObject({ name: 'Eddie', role: 'editor' })
      const [noEmail] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, 'noemail-3@imported.invalid'))
      expect(noEmail).toMatchObject({ name: 'No Email', role: 'editor' })

      const posts = await importedPosts(base)
      expect(posts.get(1)?.authorId).toBe(adaId)
      expect(posts.get(2)?.authorId).toBe(adaId)
      expect(report.notes).toContainEqual({
        subject: 'By nobody known',
        link: null,
        message:
          'Its author “ghost” isn’t in the export, so it’s credited to the person importing.',
      })
      expect(report.notes).toContainEqual({
        subject: 'No Email',
        link: null,
        message:
          'Had no usable email address, so the account uses noemail-3@imported.invalid. Change it in Users before they sign in.',
      })
    })

    test('can’t be made super admins, and need someone to credit posts to', async () => {
      const source = wxr(newSite(), [])
      const refused = async (options: Partial<WxrImportOptions>) => {
        try {
          await run(source, options)
          return null
        } catch (error) {
          return error
        }
      }
      expect(await refused({ role: 'super_admin' as never })).toBeInstanceOf(WxrImportError)
      expect(await refused({ fallbackAuthorId: newId() })).toBeInstanceOf(WxrImportError)
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('terms', () => {
    test('nest whatever their order, and are made from posts when the export doesn’t list them', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          categoryXml(11, `child-${tag}`, 'Child', `parent-${tag}`),
          categoryXml(10, `parent-${tag}`, 'Parent'),
          categoryXml(12, `lost-${tag}`, 'Lost', `nowhere-${tag}`),
          termXml(20, 'region', `europe-${tag}`, 'Europe'),
          termXml(21, 'region', `france-${tag}`, 'France', `europe-${tag}`),
          termXml(22, 'Bad Name', 'x', 'X'),
          termXml(23, 'post_format', 'post-format-aside', 'Aside'),
          itemXml({
            id: 1,
            terms: [
              ['category', `child-${tag}`, 'Child'],
              ['post_tag', `unlisted-${tag}`, 'Unlisted &amp; new'],
              ['region', `france-${tag}`, 'France'],
              ['post_format', 'post-format-aside', 'Aside'],
            ],
          }),
          itemXml({
            id: 2,
            type: 'page',
            name: `paged-${tag}`,
            terms: [['category', `parent-${tag}`, 'Parent']],
          }),
        ]),
      )
      const { db, schema } = queries()
      const bySlug = async (slug: string) =>
        (await db.select().from(schema.terms).where(eq(schema.terms.slug, slug)))[0]
      const parent = await bySlug(`parent-${tag}`)
      expect((await bySlug(`child-${tag}`))?.parentId).toBe(parent?.id ?? 'missing')
      expect((await bySlug(`lost-${tag}`))?.parentId).toBeNull()
      expect(await bySlug(`unlisted-${tag}`)).toMatchObject({ name: 'Unlisted & new' })
      const europe = await bySlug(`europe-${tag}`)
      expect((await bySlug(`france-${tag}`))?.parentId).toBe(europe?.id ?? 'missing')

      const [region] = await db
        .select()
        .from(schema.taxonomies)
        .where(eq(schema.taxonomies.slug, 'region'))
      // Made by the import, and nested because the old site's terms were.
      expect(region).toMatchObject({ name: 'Region', hierarchical: true })
      const [category] = await db
        .select()
        .from(schema.taxonomies)
        .where(eq(schema.taxonomies.slug, 'category'))
      expect(category?.postTypes).toEqual(['post', 'page'])

      const posts = await importedPosts(base)
      expect(await termsOf(posts.get(1)?.id ?? '')).toEqual([
        { slug: `child-${tag}`, taxonomy: 'category' },
        { slug: `unlisted-${tag}`, taxonomy: 'tag' },
        { slug: `france-${tag}`, taxonomy: 'region' },
      ])
      expect(await termsOf(posts.get(2)?.id ?? '')).toEqual([
        { slug: `parent-${tag}`, taxonomy: 'category' },
      ])
      expect(report.skipped).toEqual({
        'Terms in “Bad Name”, which can’t be set up here': 1,
        'Post formats, which aren’t used here': 2,
      })
      const notes = messages(report)
      expect(notes).toContain(
        `Its parent “nowhere-${tag}” isn’t in the export, so it’s at the top level.`,
      )
      expect(notes).toContain(
        'The taxonomy “category” now applies to page items as well, as it did on the old site.',
      )
      expect(notes).toContain(
        'The taxonomy “Bad Name” wasn’t set up, because its name can’t be used in addresses here.',
      )
    })

    test('a taxonomy isn’t set up where a page already is', async () => {
      const slug = `shelf${tag.replace(/[^a-z]/g, '')}`
      const { db, schema } = queries()
      await db.insert(schema.posts).values({
        type: 'page',
        slug,
        title: 'Shelf',
        authorId: adaId,
        status: 'published',
        publishedAt: new Date('2024-01-01T00:00:00Z'),
      })
      const report = await run(wxr(newSite(), [termXml(1, slug, 'books', 'Books')]))
      const [taxonomy] = await db
        .select()
        .from(schema.taxonomies)
        .where(eq(schema.taxonomies.slug, slug))
      expect(taxonomy).toBeUndefined()
      expect(messages(report)).toContain(
        `The taxonomy “${slug}” wasn’t set up, because the site already uses /${slug} for something else.`,
      )
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('comments', () => {
    test('deep threads stop at the deepest level threads go here', async () => {
      const base = newSite()
      const thread = Array.from({ length: 12 }, (_, index) => ({
        id: index + 1,
        parent: index,
        date: `2024-05-02 10:${String(index).padStart(2, '0')}:00`,
      }))
      await run(wxr(base, [itemXml({ id: 1, comments: thread })]))
      const comments = await commentsOf((await importedPosts(base)).get(1)?.id ?? '')
      expect(comments).toHaveLength(12)
      const depth = new Map<string, number>()
      for (const comment of comments) {
        depth.set(comment.id, comment.parentId ? (depth.get(comment.parentId) ?? 0) + 1 : 1)
      }
      expect(Math.max(...depth.values())).toBe(MAX_THREAD_DEPTH)
      // Each reply still comes after what it answers.
      expect(
        comments
          .slice(MAX_THREAD_DEPTH)
          .every((c) => c.parentId === comments[MAX_THREAD_DEPTH - 2]?.id),
      ).toBe(true)
    })

    test('replies to what was left out move up, and odd data doesn’t stop the rest', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({
            id: 1,
            comments: [
              { id: 1, type: 'pingback', content: 'Linked' },
              { id: 2, parent: 1, content: 'Reply to a pingback', date: '2024-05-02 11:00:00' },
              { id: 3, content: '<p> </p>' },
              { id: 4, parent: 3, content: 'Reply to nothing', date: '2024-05-02 12:00:00' },
              { id: 5, parent: 6, content: 'Loop A', date: '2024-05-02 13:00:00' },
              { id: 6, parent: 5, content: 'Loop B', date: '2024-05-02 14:00:00' },
              { id: 7, type: 'note', content: 'An editor’s note' },
              { id: 8, approved: '0', content: 'Held', date: '2024-05-02 15:00:00' },
              { id: 9, approved: 'trash', content: 'Binned', date: '2024-05-02 16:00:00' },
              {
                id: 10,
                approved: 'post-trashed',
                content: 'Went with the post',
                date: '2024-05-02 17:00:00',
              },
              {
                id: 11,
                author: '',
                email: 'not an email',
                url: 'javascript:alert(1)',
                content: 'Who?',
                date: '2024-05-02 18:00:00',
              },
              // Listed before the comment it answers, which the old site's own order doesn't promise.
              { id: 12, parent: 13, content: 'Early reply', date: '2024-05-02 20:00:00' },
              { id: 13, content: 'Late parent', date: '2024-05-02 19:00:00' },
            ],
          }),
        ]),
      )
      const comments = await commentsOf((await importedPosts(base)).get(1)?.id ?? '')
      const byContent = new Map(comments.map((comment) => [comment.content, comment]))
      expect(byContent.get('Reply to a pingback')?.parentId).toBeNull()
      expect(byContent.get('Reply to nothing')?.parentId).toBeNull()
      const loop = [byContent.get('Loop A'), byContent.get('Loop B')]
      expect(loop.filter((comment) => comment?.parentId === null)).toHaveLength(1)
      expect(byContent.get('Held')?.status).toBe('pending')
      expect(byContent.get('Binned')?.status).toBe('trash')
      expect(byContent.get('Went with the post')?.status).toBe('trash')
      expect(byContent.get('Who?')).toMatchObject({
        authorName: 'Anonymous',
        authorEmail: null,
        authorUrl: null,
      })
      expect(byContent.get('Early reply')?.parentId).toBe(
        byContent.get('Late parent')?.id ?? 'missing',
      )
      expect(comments).toHaveLength(10)
      expect(report.skipped).toEqual({
        'Pingbacks and trackbacks': 1,
        'Empty comments': 1,
        'Comments of type “note”': 1,
      })
    })

    test('pingbacks come in when asked for', async () => {
      const base = newSite()
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, comments: [{ id: 1, type: 'trackback', content: 'Linked' }] }),
        ]),
        { includePingbacks: true },
      )
      expect(report.comments.imported).toBe(1)
    })

    test('new comments on a post imported before come in on the next run', async () => {
      const base = newSite()
      await run(wxr(base, [itemXml({ id: 1, comments: [{ id: 1, content: 'First' }] })]))
      const report = await run(
        wxr(base, [
          itemXml({
            id: 1,
            comments: [
              { id: 1, content: 'First' },
              { id: 2, parent: 1, content: 'Later', date: '2024-06-01 10:00:00' },
            ],
          }),
        ]),
      )
      expect(report.comments).toEqual({ imported: 1, existing: 1, skipped: 0 })
      const comments = await commentsOf((await importedPosts(base)).get(1)?.id ?? '')
      expect(comments[1]?.parentId).toBe(comments[0]?.id ?? 'missing')
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('menus', () => {
    test('keep their order, nesting and links, wherever the pages ended up', async () => {
      await writeSetting('nav.menus', { primary: [], footer: [] })
      const base = newSite()
      const report = await run(
        wxr(base, [
          categoryXml(50, `news-${tag}`, 'News'),
          itemXml({ id: 1, type: 'page', name: `home-${tag}`, title: 'Home' }),
          itemXml({ id: 2, type: 'page', name: `shop-${tag}`, link: `${base}/shop-${tag}/` }),
          itemXml({ id: 3, type: 'page', status: 'trash' }),
          menuItemXml({
            id: 10,
            menu: 'header-menu',
            order: 2,
            kind: 'custom',
            url: `${base}/shop-${tag}`,
            title: 'Shop',
          }),
          menuItemXml({ id: 11, menu: 'header-menu', order: 1, kind: 'post_type', objectId: 1 }),
          menuItemXml({
            id: 12,
            menu: 'header-menu',
            order: 3,
            kind: 'taxonomy',
            objectId: 50,
            object: 'category',
          }),
          menuItemXml({
            id: 13,
            menu: 'header-menu',
            order: 4,
            kind: 'custom',
            url: `${base}/old/path/?x=1`,
            title: 'Old',
            parent: 11,
          }),
          menuItemXml({
            id: 14,
            menu: 'header-menu',
            order: 5,
            kind: 'custom',
            url: 'javascript:alert(1)',
            title: 'Bad',
          }),
          menuItemXml({
            id: 15,
            menu: 'header-menu',
            order: 6,
            kind: 'post_type',
            objectId: 3,
            title: 'Gone',
          }),
          menuItemXml({
            id: 16,
            menu: 'header-menu',
            order: 7,
            kind: 'custom',
            url: 'https://elsewhere.example/',
            title: 'Away',
            parent: 15,
            newTab: true,
          }),
          menuItemXml({
            id: 17,
            menu: 'header-menu',
            order: 8,
            kind: 'custom',
            url: '/draft',
            status: 'draft',
          }),
          menuItemXml({
            id: 18,
            menu: 'footer-links',
            order: 1,
            kind: 'custom',
            url: '/contact',
            title: 'Contact',
          }),
          menuItemXml({
            id: 19,
            menu: 'social',
            order: 1,
            kind: 'custom',
            url: 'https://social.example/me',
            title: 'Me',
          }),
        ]),
      )
      const posts = await importedPosts(base)
      const menus = (await setting('nav.menus')) as Record<string, NavItem[]>
      const shape = (items: readonly NavItem[]): unknown[] =>
        items.map((item) => ({
          label: item.label,
          target: item.target,
          openInNewTab: item.openInNewTab,
          children: shape(item.children),
        }))
      expect(shape(menus['primary'] ?? [])).toEqual([
        {
          label: 'Home',
          target: { kind: 'post', postId: posts.get(1)?.id },
          openInNewTab: false,
          children: [
            {
              label: 'Old',
              target: { kind: 'url', url: '/old/path/?x=1' },
              openInNewTab: false,
              children: [],
            },
          ],
        },
        // A link to the old address of a page that came across points at that page.
        {
          label: 'Shop',
          target: { kind: 'post', postId: posts.get(2)?.id },
          openInNewTab: false,
          children: [],
        },
        {
          label: 'News',
          target: { kind: 'url', url: `/category/news-${tag}` },
          openInNewTab: false,
          children: [],
        },
        // Its parent links to a page that wasn't imported, so it moved up.
        {
          label: 'Away',
          target: { kind: 'url', url: 'https://elsewhere.example/' },
          openInNewTab: true,
          children: [],
        },
      ])
      expect(shape(menus['footer'] ?? [])).toEqual([
        {
          label: 'Contact',
          target: { kind: 'url', url: '/contact' },
          openInNewTab: false,
          children: [],
        },
      ])
      expect(shape(menus['social'] ?? [])).toEqual([
        {
          label: 'Me',
          target: { kind: 'url', url: 'https://social.example/me' },
          openInNewTab: false,
          children: [],
        },
      ])
      expect(report.menus).toEqual({ imported: 3, existing: 0, skipped: 3 })
      expect(report.skipped).toMatchObject({
        'Menu items whose page or link wasn’t imported': 2,
        'Menu items the old site hadn’t saved': 1,
      })

      // A second site's menu doesn't take over the spots now filled.
      const second = await run(
        wxr(newSite(), [
          menuItemXml({ id: 1, menu: 'primary', order: 1, kind: 'custom', url: '/x', title: 'X' }),
        ]),
      )
      expect(second.menus.imported).toBe(1)
      const after = (await setting('nav.menus')) as Record<string, NavItem[]>
      expect(after['primary']).toEqual(menus['primary'] ?? [])
      expect(after['primary-2']?.map((item) => item.label)).toEqual(['X'])
    })

    test('nest at most as deep as menus go here', async () => {
      await writeSetting('nav.menus', { primary: [] })
      const items = Array.from({ length: 11 }, (_, index) =>
        menuItemXml({
          id: index + 1,
          menu: 'deep',
          order: index,
          kind: 'custom',
          url: `/level-${index + 1}`,
          title: `Level ${index + 1}`,
          parent: index,
        }),
      )
      await run(wxr(newSite(), items))
      const menus = (await setting('nav.menus')) as Record<string, NavItem[]>
      let level = menus['primary'] ?? []
      for (let depth = 1; depth < 8; depth += 1) level = level[0]?.children ?? []
      // The eighth level holds the rest, side by side.
      expect(level.map((item) => item.label)).toEqual([
        'Level 8',
        'Level 9',
        'Level 10',
        'Level 11',
      ])
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('the site’s details', () => {
    test('a right-to-left language sets the direction, and the platform’s stock tagline is left out', async () => {
      await writeSetting('site.general', settingsDefaults['site.general'])
      const report = await run(
        wxr(newSite(), [], {
          title: 'موقعي',
          description: 'Just another blog site',
          language: 'ar',
        }),
      )
      expect(report.settings.sort()).toEqual(['direction', 'locale', 'title'])
      expect(await setting('site.general')).toMatchObject({
        title: 'موقعي',
        tagline: '',
        locale: 'ar',
        direction: 'rtl',
      })
    })

    test('aren’t changed once the site has its own', async () => {
      await writeSetting('site.general', { ...settingsDefaults['site.general'], title: 'Mine' })
      const report = await run(wxr(newSite(), [], { title: 'Theirs', language: 'fr' }))
      expect(report.settings).toEqual(['locale'])
      expect(await setting('site.general')).toMatchObject({ title: 'Mine', locale: 'fr' })
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('files', () => {
    const pdf = (size = 200) => {
      const bytes = new Uint8Array(size)
      bytes.set(new TextEncoder().encode('%PDF-1.4\n'))
      return bytes
    }
    const attachment = (id: number, url: string, fields: Partial<ItemFields> = {}) =>
      itemXml({
        id,
        type: 'attachment',
        status: 'inherit',
        title: `File ${id}`,
        content: '',
        attachmentUrl: url,
        ...fields,
      })

    test('come in whatever the file’s order, and every way content refers to one finds it', async () => {
      const base = newSite()
      const host = new URL(base).host
      const photo = `${base}/wp-content/uploads/2024/05/photo.jpg`
      const guide = `${base}/wp-content/uploads/2024/05/guide.pdf`
      web.set(photo, await testPng(900, 600, '#a35'))
      web.set(guide, pdf())
      fetched.length = 0
      const report = await run(
        wxr(base, [
          // The post comes before its files, and uses the photo five ways.
          itemXml({
            id: 1,
            title: 'Pictures',
            meta: { _thumbnail_id: '5' },
            content: [
              `<img class="wp-image-5" src="${base}/wp-content/uploads/2024/05/photo-300x200.jpg" alt="">`,
              `<img src="${base.replace('https://', 'http://www.')}/wp-content/uploads/2024/05/photo-scaled.jpg" alt="Scaled">`,
              `<img src="https://i0.wp.com/${host}/wp-content/uploads/2024/05/photo.jpg?w=640" alt="Photon">`,
              '<img src="/wp-content/uploads/2024/05/photo-1024x683.jpg" alt="Relative">',
              `<img src="${photo}" alt="Original">`,
              `<p><a href="${guide}">The guide</a> and <a href="${base}/about/">about us</a></p>`,
              '<img src="https://elsewhere.example/picture.png" alt="Elsewhere">',
            ].join('\n'),
          }),
          attachment(5, photo, { meta: { _wp_attachment_image_alt: 'A photo' } }),
          attachment(6, guide),
        ]),
      )
      expect(report.media).toEqual({ imported: 2, existing: 0, skipped: 0 })
      // Each file is fetched once, as the original: never one of its resized copies.
      expect(fetched.sort()).toEqual([guide, photo].sort())

      const post = (await importedPosts(base)).get(1)
      const library = await mediaRow(post?.featuredImageId)
      expect(library).toMatchObject({ altText: 'A photo', width: 900 })
      const images = imagesIn(post?.contentAst ?? {})
      expect(
        images.slice(0, 5).map((image) => [image['mediaId'], image['src'], image['alt']]),
      ).toEqual([
        [library?.id, library?.url, 'A photo'],
        [library?.id, library?.url, 'Scaled'],
        [library?.id, library?.url, 'Photon'],
        [library?.id, library?.url, 'Relative'],
        [library?.id, library?.url, 'Original'],
      ])
      // An image from another site stays where it is.
      expect(images[5]).toEqual({ src: 'https://elsewhere.example/picture.png', alt: 'Elsewhere' })
      expect(messages(report)).toContain('Images from other sites still load from those sites.')

      const { db, schema } = queries()
      const [file] = await db
        .select()
        .from(schema.media)
        .where(eq(schema.media.filename, 'guide.pdf'))
      expect(post?.contentHtml).toContain(`<a href="${file?.url}">The guide</a>`)
      // A link to one of the old site's pages is left for its old addresses to redirect.
      expect(post?.contentHtml).toContain(`<a href="${base}/about/">about us</a>`)
    })

    test('a file the export doesn’t list is fetched from the old site, once for every post using it', async () => {
      const base = newSite()
      const only = `${base}/wp-content/uploads/2023/01/only-150x150.png`
      web.set(only, await testPng(150, 150, '#5a3'))
      fetched.length = 0
      const report = await run(
        wxr(base, [
          itemXml({ id: 1, content: `<img src="${only}" alt="One">` }),
          itemXml({ id: 2, content: `<img src="${only}" alt="Two">` }),
        ]),
      )
      expect(fetched).toEqual([only])
      expect(report.media).toEqual({ imported: 1, existing: 0, skipped: 0 })
      const posts = await importedPosts(base)
      const first = imagesIn(posts.get(1)?.contentAst ?? {})[0]
      const second = imagesIn(posts.get(2)?.contentAst ?? {})[0]
      expect(first?.['mediaId']).toBeString()
      expect(second?.['mediaId']).toBe(first?.['mediaId'] as string)
    })

    test('one that can’t be fetched keeps its old address, and comes in on a later run', async () => {
      const base = newSite()
      const missing = `${base}/wp-content/uploads/2022/02/late.png`
      const source = wxr(base, [
        attachment(7, missing),
        itemXml({
          id: 1,
          title: 'Late',
          meta: { _thumbnail_id: '7' },
          content: `<img class="wp-image-7" src="${missing}" alt="Late">`,
        }),
      ])
      const first = await run(source)
      expect(first.media).toEqual({ imported: 0, existing: 0, skipped: 1 })
      expect(first.skipped).toMatchObject({ 'Files that couldn’t be brought in': 1 })
      expect(first.notes).toContainEqual({
        subject: 'File 7',
        link: missing,
        message: 'Not brought in: The old site answered 404 for it.',
      })
      const notes = messages(first)
      expect(notes).toContain('Some of its images or files still load from the old site.')
      expect(notes).toContain('Its featured image wasn’t brought in.')
      const before = (await importedPosts(base)).get(1)
      expect(before?.featuredImageId).toBeNull()
      expect(imagesIn(before?.contentAst ?? {})).toEqual([{ src: missing, alt: 'Late' }])

      web.set(missing, await testPng(320, 200, '#35a'))
      const second = await run(source)
      expect(second.media).toEqual({ imported: 1, existing: 0, skipped: 0 })
      expect(second.posts).toEqual({ imported: 0, existing: 1, skipped: 0 })
      const after = (await importedPosts(base)).get(1)
      const library = await mediaRow(after?.featuredImageId)
      expect(library?.width).toBe(320)
      expect(after?.version).toBe(2)
      expect(imagesIn(after?.contentAst ?? {})).toEqual([
        { src: library?.url, alt: 'Late', mediaId: library?.id },
      ])
      const { db, schema } = queries()
      const revisions = await db
        .select()
        .from(schema.revisions)
        .where(eq(schema.revisions.postId, after?.id ?? ''))
        .orderBy(asc(schema.revisions.version))
      expect(revisions.map((revision) => revision.message)).toEqual([
        'Imported from a WXR export',
        'Images brought in from the export',
      ])
    })

    test('the library’s refusals are noted, and nothing is stored for them', async () => {
      const base = newSite()
      const text = `${base}/wp-content/uploads/2021/notes.txt`
      const huge = `${base}/wp-content/uploads/2021/huge.pdf`
      web.set(text, new TextEncoder().encode('plain words'))
      web.set(huge, pdf(1024 * 1024 + 1))
      const report = await run(wxr(base, [attachment(1, text), attachment(2, huge)]))
      expect(report.media).toEqual({ imported: 0, existing: 0, skipped: 2 })
      const notes = messages(report)
      expect(notes).toContain('Not brought in: this type of file can’t be in the library here.')
      expect(notes).toContain(
        'Not brought in: it’s larger than uploads may be here (MEDIA_MAX_UPLOAD_MB).',
      )
    })

    test('the same file twice is stored once', async () => {
      const base = newSite()
      const bytes = await testPng(64, 64, '#123')
      web.set(`${base}/wp-content/uploads/a.png`, bytes)
      web.set(`${base}/wp-content/uploads/b.png`, bytes)
      const report = await run(
        wxr(base, [
          attachment(1, `${base}/wp-content/uploads/a.png`),
          attachment(2, `${base}/wp-content/uploads/b.png`),
          itemXml({ id: 3, meta: { _thumbnail_id: '1' } }),
          itemXml({ id: 4, meta: { _thumbnail_id: '2' } }),
        ]),
      )
      expect(report.media).toEqual({ imported: 1, existing: 1, skipped: 0 })
      const posts = await importedPosts(base)
      expect(posts.get(3)?.featuredImageId).toBeString()
      expect(posts.get(4)?.featuredImageId).toBe(posts.get(3)?.featuredImageId ?? 'missing')
    })

    test('a gallery that names no images shows those uploaded to the post, in the old site’s order', async () => {
      const base = newSite()
      const [one, two, other] = ['one', 'two', 'other'].map(
        (file) => `${base}/wp-content/uploads/${file}.png`,
      ) as [string, string, string]
      web.set(one, await testPng(40, 40, '#111'))
      web.set(two, await testPng(40, 40, '#222'))
      web.set(other, await testPng(40, 40, '#333'))
      await run(
        wxr(base, [
          attachment(11, one, { parent: 1, menuOrder: 2 }),
          attachment(12, two, { parent: 1, menuOrder: 1, excerpt: 'Second caption' }),
          attachment(13, other, { parent: 2 }),
          itemXml({ id: 1, content: '[gallery columns="3"]' }),
          itemXml({ id: 2, content: '[gallery ids="11,12" exclude="11"]' }),
        ]),
      )
      const posts = await importedPosts(base)
      const { db, schema } = queries()
      const byName = async (filename: string) =>
        (await db.select().from(schema.media).where(eq(schema.media.filename, filename)))[0]?.id
      expect(imagesIn(posts.get(1)?.contentAst ?? {}).map((image) => image['mediaId'])).toEqual([
        await byName('two.png'),
        await byName('one.png'),
      ])
      expect(posts.get(1)?.contentHtml).toContain('Second caption')
      expect(imagesIn(posts.get(2)?.contentAst ?? {}).map((image) => image['mediaId'])).toEqual([
        await byName('two.png'),
      ])
    })

    test('can be left out, and come in on a later run', async () => {
      const base = newSite()
      const file = `${base}/wp-content/uploads/later.png`
      web.set(file, await testPng(50, 50, '#444'))
      const source = wxr(base, [
        attachment(1, file),
        itemXml({ id: 2, content: `<img class="wp-image-1" src="${file}" alt="">` }),
      ])
      fetched.length = 0
      const without = await run(source, { includeMedia: false })
      expect(fetched).toEqual([])
      expect(without.media).toEqual({ imported: 0, existing: 0, skipped: 1 })
      expect(without.skipped).toMatchObject({ 'Files, since bringing them in was turned off': 1 })
      // Leaving files out was the plan, so posts aren't each told about it.
      expect(messages(without)).not.toContain(
        'Some of its images or files still load from the old site.',
      )

      const noStorage = await importWxr(
        { ...server.runtime, media: { storage: null, images: null } },
        wxr(newSite(), [attachment(1, file)]),
        { fallbackAuthorId: adaId, mediaFetcher: () => fakeWeb },
      )
      expect(noStorage.skipped).toMatchObject({
        'Files, since this server has no file storage set up': 1,
      })

      const later = await run(source)
      expect(later.media).toEqual({ imported: 1, existing: 0, skipped: 0 })
      const post = (await importedPosts(base)).get(2)
      expect(imagesIn(post?.contentAst ?? {})[0]?.['mediaId']).toBeString()
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('importing from the admin', () => {
    let admin = ''
    let editor = ''
    beforeAll(async () => {
      admin = await server.signIn(ADMIN.email, ADMIN.password)
      editor = (await server.userWithRole('editor')).cookie
    })

    const upload = (cookie: string, fields: Record<string, string | Blob>) => {
      const form = new FormData()
      for (const [key, value] of Object.entries(fields)) {
        if (value instanceof Blob) form.append(key, value, 'export.xml')
        else form.append(key, value)
      }
      return server.request('/api/import/wxr', {
        method: 'POST',
        headers: { cookie, origin: 'http://admin.test' },
        body: form,
      })
    }

    const events = async (response: Response) =>
      (await response.text())
        .split('\n')
        .filter(Boolean)
        .map(
          (line) => JSON.parse(line) as { type: string; report?: ImportReport; message?: string },
        )

    test('streams its progress, then the report', async () => {
      const base = newSite()
      const items = Array.from({ length: 30 }, (_, index) =>
        itemXml({ id: index + 1, name: `streamed-${index}-${tag}`, creator: 'nobody-known' }),
      )
      const response = await upload(admin, {
        file: new Blob([wxr(base, items)], { type: 'text/xml' }),
        role: 'editor',
        media: 'false',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('application/x-ndjson')
      const all = await events(response)
      const done = all.at(-1)
      expect(done?.type).toBe('done')
      expect(done?.report?.posts.imported).toBe(30)
      expect(done?.report?.source).toBe(`wxr:${base}`)
      expect(all.slice(0, -1).every((event) => event.type === 'progress')).toBe(true)
      // The import ran as the person who started it, so their account gets unknown authors' posts.
      expect((await importedPosts(base)).get(1)?.authorId).toBe(adaId)
    })

    test('a file that isn’t an export says so in the stream', async () => {
      const response = await upload(admin, { file: new Blob(['<rss><channel/></rss>']) })
      const all = await events(response)
      expect(all.at(-1)).toEqual({
        type: 'error',
        message: 'This isn’t a WXR export: it has none of the format’s elements.',
      })
    })

    test('only one runs at a time, and a lock left by one that died expires', async () => {
      const { db, schema } = queries()
      await db
        .insert(schema.settings)
        .values({ key: 'system.import-lock', value: {}, autoload: false })
      const refused = await upload(admin, { file: new Blob([wxr(newSite(), [])]) })
      expect(refused.status).toBe(409)
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
        'import_running',
      )

      await db
        .update(schema.settings)
        .set({ updatedAt: new Date(Date.now() - 10 * 60 * 1000) })
        .where(eq(schema.settings.key, 'system.import-lock'))
      const after = await upload(admin, { file: new Blob([wxr(newSite(), [])]) })
      expect((await events(after)).at(-1)?.type).toBe('done')
      // And it lets go when it's finished.
      const [lock] = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, 'system.import-lock'))
      expect(lock).toBeUndefined()
    })

    test('is for super admins, and checks what it’s sent', async () => {
      const file = new Blob([wxr(newSite(), [])])
      expect((await upload(editor, { file })).status).toBe(403)
      expect((await upload('', { file })).status).toBe(401)
      const codeOf = async (response: Response) => [
        response.status,
        ((await response.json()) as { error: { code: string } }).error.code,
      ]
      expect(await codeOf(await upload(admin, { role: 'author' }))).toEqual([400, 'file_required'])
      expect(await codeOf(await upload(admin, { file, role: 'super_admin' }))).toEqual([
        400,
        'invalid_role',
      ])
      expect(await codeOf(await upload(admin, { file, media: 'yes' }))).toEqual([
        400,
        'invalid_field',
      ])
      expect(await codeOf(await upload(admin, { file, extra: 'x' }))).toEqual([
        400,
        'unknown_field',
      ])
      expect(await codeOf(await upload(admin, { file: new Blob([]) }))).toEqual([400, 'empty_file'])
      const json = await server.request('/api/import/wxr', {
        method: 'POST',
        headers: { cookie: admin, origin: 'http://admin.test', 'content-type': 'application/json' },
        body: '{}',
      })
      expect(await codeOf(json)).toEqual([415, 'expected_multipart'])
    })
  })

  // -----------------------------------------------------------------------------------------------

  describe('broken exports', () => {
    test('a file that isn’t a WXR export changes nothing', async () => {
      const { db, schema } = queries()
      const recordsBefore = (await db.select().from(schema.importRecords)).length
      const siteBefore = (await tagVersions(server.handle, ['site']))['site']
      let failure: unknown = null
      try {
        await run(
          '<?xml version="1.0"?><rss><channel><title>Just RSS</title><item><title>x</title></item></channel></rss>',
        )
      } catch (error) {
        failure = error
      }
      expect(failure).toBeInstanceOf(WxrError)
      expect((await db.select().from(schema.importRecords)).length).toBe(recordsBefore)
      expect((await tagVersions(server.handle, ['site']))['site']).toBe(siteBefore ?? 0)
    })

    test('an export cut off halfway is found out before any post is written, and the whole one imports', async () => {
      const base = newSite()
      const full = wxr(base, [
        itemXml({ id: 1, name: `before-${tag}` }),
        itemXml({ id: 2, name: `after-${tag}` }),
      ])
      const cut = full.slice(0, full.indexOf('<wp:post_id>2'))
      let failure: unknown = null
      try {
        await run(cut)
      } catch (error) {
        failure = error
      }
      expect(failure).toBeInstanceOf(WxrError)
      // The first reading, for people and files, reaches the break before posts are read.
      expect([...(await importedPosts(base)).keys()]).toEqual([])
      const report = await run(full)
      expect(report.posts).toEqual({ imported: 2, existing: 0, skipped: 0 })
    })

    test('an export that doesn’t say where it came from is refused', async () => {
      let failure: unknown = null
      try {
        await run(wxr('', [itemXml({ id: 1 })]))
      } catch (error) {
        failure = error
      }
      expect(failure).toBeInstanceOf(WxrImportError)
      const { db, schema } = queries()
      const records = await db
        .select()
        .from(schema.importRecords)
        .where(inArray(schema.importRecords.source, ['wxr:', 'wxr:undefined']))
      expect(records).toEqual([])
    })
  })
})

// -------------------------------------------------------------------------------------------------
// The command line, against a database file, as someone would run it
// -------------------------------------------------------------------------------------------------

describe('libsql command line', () => {
  let dir = ''
  let url = ''
  const serverDir = Bun.fileURLToPath(new URL('..', import.meta.url))

  const cli = async (args: string[], env: Record<string, string> = {}) => {
    const child = Bun.spawn([process.execPath, 'src/cli/import-wxr.ts', ...args], {
      cwd: serverDir,
      env: {
        ...process.env,
        ...testEnv,
        DATABASE_URL: url,
        MEDIA_STORAGE: 'local',
        MEDIA_DIR: join(dir, 'media'),
        ...env,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, code }
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of import '))
    url = `file:${join(dir, 'site.db')}`
  })

  afterAll(() => removeDir(dir))

  test('explains itself when given nothing to import', async () => {
    const { code, stderr } = await cli([])
    expect(code).toBe(1)
    expect(stderr).toContain('Usage: bun run import:wxr <export.xml>')
  })

  test('refuses before the site has an admin, and roles it can’t give', async () => {
    const path = Bun.fileURLToPath(FIXTURE)
    const noAdmin = await cli([path])
    expect(noAdmin.code).toBe(1)
    expect(noAdmin.stderr).toContain('There’s no admin account yet.')
    const badRole = await cli([path, '--role', 'super_admin'])
    expect(badRole.code).toBe(1)
    expect(badRole.stderr).toContain('--role must be editor, author, contributor or subscriber')
    const missing = await cli([join(dir, 'nope.xml')])
    expect(missing.stderr).toContain('There’s no file at')
  })

  test('imports, prints a report, saves it, and finds everything there the second time', async () => {
    const handle = await createLibsqlDatabase({ url })
    try {
      await migrateDatabase(handle)
      await seedDatabase(handle)
      const { db, schema } = commonQueries(handle)
      await db
        .insert(schema.users)
        .values({ name: 'Owner', email: 'owner@example.com', role: 'super_admin' })
    } finally {
      await handle.close()
    }

    const path = Bun.fileURLToPath(FIXTURE)
    const reportFile = join(dir, 'report.json')
    // The old site is gone, but its uploads folder was kept.
    const uploads = join(dir, 'uploads')
    await Bun.write(join(uploads, '2025', '03', 'harbour.jpg'), await testPng(300, 200))
    const first = await cli([path, '--uploads', uploads, '--report', reportFile])
    expect(first.stderr).toBe('')
    expect(first.code).toBe(0)
    expect(first.stdout).toContain('Imported from https://old.example.com')
    expect(first.stdout).toContain('Posts      4 imported\n')
    expect(first.stdout).toContain('Files      1 imported\n')
    expect(first.stdout).toContain('Comments   3 imported, 1 skipped')
    expect(first.stdout).toContain('Site settings taken from the export:')
    const saved = (await Bun.file(reportFile).json()) as ImportReport
    expect(saved.posts.imported).toBe(4)

    const second = await cli([path, '--no-media'])
    expect(second.code).toBe(0)
    expect(second.stdout).toContain('Posts      0 imported, 4 already here\n')
    expect(second.stdout).toContain('Files      0 imported, 1 already here\n')
  }, 60_000)
})
