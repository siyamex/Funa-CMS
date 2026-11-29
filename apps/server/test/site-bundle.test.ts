import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { eq } from 'drizzle-orm'
import { filenameFromUrl } from '../src/import/media-download'
import { importSite, SITE_BUNDLE_FORMAT } from '../src/import/site-bundle'
import type { ImportReport } from '../src/import/wxr'
import { createLocalStorage } from '../src/media/storage-local'
import type { ImportEvent } from '../src/routes/import'
import { ADMIN, startTestServer, type TestServer } from './helpers'
import { testPng } from './images'

/**
 * A whole site exported to one file and brought into another: everything keeps its id, files are
 * fetched from the old site and every reference to them follows, people are matched by email address,
 * and running it again adds nothing. The site being exported runs on each engine; the one it goes to
 * is libSQL, so two Postgres databases never run at once.
 */
type Json = Record<string, unknown>
interface Saved {
  id: string
  version: number
  slug: string
  contentAst: { content: Json[] }
}
interface Bundle {
  format: string
  version: number
  site: { url: string }
  settings: Record<string, unknown>
  users: Json[]
  terms: Json[]
  media: Json[]
  posts: (Json & { id: string; type: string; terms: string[] })[]
  comments: (Json & { id: string; status: string })[]
  redirects: Json[]
}

const section = (...content: Json[]) => ({ type: 'section', content })
const doc = (...content: Json[]) => ({ type: 'doc', content })
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const published = () => ({
  status: 'published',
  publishedAt: new Date(Date.now() - 60_000).toISOString(),
})

const BUNDLED = [
  'comments.policy',
  'forms.notify',
  'media.images',
  'nav.menus',
  'site.css',
  'site.general',
  'site.reading',
  'theme.active',
]

describe.each(engineNames)('%s', (name) => {
  let old: TestServer
  let target: TestServer
  let narrow: TestServer
  const dirs: string[] = []
  let admin = ''
  let author = { id: '', cookie: '' }
  let otherAdmin = { id: '', cookie: '' }
  let bundle: Bundle
  const made: Record<string, Saved> = {}
  let mediaId = ''
  let mediaUrl = ''
  let spamId = ''
  let commentId = ''
  let termId = ''

  const storage = () => {
    const dir = mkdtempSync(join(tmpdir(), 'of bundle '))
    dirs.push(dir)
    return createLocalStorage(dir)
  }
  const send = async <T = Saved>(
    server: TestServer,
    method: string,
    path: string,
    body: unknown,
    cookie: string,
  ) => {
    const response = await server.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as T
  }
  /** Files come from the old site, as the importer would download them. */
  const fromOld = (ownHosts: readonly string[]) => {
    expect(ownHosts).toContain('localhost:3000')
    return async (address: string) => {
      const url = new URL(address)
      const response = await old.request(`${url.pathname}${url.search}`)
      if (!response.ok) throw new Error(`${response.status} for ${address}`)
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        filename: filenameFromUrl(address),
      }
    }
  }
  const adminOf = async (server: TestServer) => {
    const { db, schema } = commonQueries(server.handle)
    const [row] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, ADMIN.email))
    return row?.id ?? ''
  }

  beforeAll(async () => {
    old = await startTestServer(name, {}, { media: { storage: storage(), images: null } })
    target = await startTestServer(
      'libsql',
      { BASE_URL: 'http://new.test' },
      { media: { storage: storage(), images: null } },
    )
    narrow = await startTestServer('libsql', {}, { media: { storage: storage(), images: null } })
    for (const server of [old, target, narrow]) await server.setUp()
    admin = await old.signIn(ADMIN.email, ADMIN.password)
    author = await old.userWithRole('author')
    otherAdmin = await old.userWithRole('super_admin')

    // A file, a category, and the posts that use them.
    const form = new FormData()
    form.append('file', new File([await testPng(40, 30)], 'harbour.png', { type: 'image/png' }))
    form.append('altText', 'The harbour')
    const uploaded = await old.request('/api/media', {
      method: 'POST',
      headers: { cookie: admin },
      body: form,
    })
    expect(uploaded.status).toBe(201)
    const media = (await uploaded.json()) as { id: string; url: string }
    mediaId = media.id
    mediaUrl = media.url
    const term = await send<{ id: string }>(
      old,
      'POST',
      '/api/taxonomies/category/terms',
      { name: 'Harbours', slug: 'harbours' },
      admin,
    )
    termId = term.id

    made['saved'] = await send(
      old,
      'POST',
      '/api/posts',
      {
        type: 'pattern',
        slug: 'call-to-action',
        title: 'Call to action',
        contentAst: doc(section(text('Join us'))),
        ...published(),
      },
      admin,
    )
    made['home'] = await send(
      old,
      'POST',
      '/api/posts',
      {
        type: 'page',
        slug: 'welcome',
        title: 'Welcome',
        meta: { css: '.welcome { color: teal }', seo: { ogImageId: mediaId } },
        featuredImageId: mediaId,
        contentAst: doc(
          section(
            text('Hello'),
            { type: 'image', attrs: { src: mediaUrl, mediaId, alt: 'The harbour' } },
            { type: 'html', attrs: { code: '<b>Widget</b>', height: 200 } },
          ),
          { type: 'savedSection', attrs: { ref: made['saved'].id } },
        ),
        ...published(),
      },
      admin,
    )
    made['child'] = await send(
      old,
      'POST',
      '/api/posts',
      {
        type: 'page',
        slug: 'about',
        title: 'About',
        parentId: made['home'].id,
        contentAst: doc(section(text('About us'))),
        ...published(),
      },
      admin,
    )
    made['post'] = await send(
      old,
      'POST',
      '/api/posts',
      {
        type: 'post',
        slug: 'first-post',
        title: 'First post',
        contentAst: doc(text('Words')),
        ...published(),
      },
      author.cookie,
    )
    await send(
      old,
      'PUT',
      `/api/posts/${made['post'].id}/terms`,
      { termIds: [termId] },
      author.cookie,
    )
    made['draft'] = await send(
      old,
      'POST',
      '/api/posts',
      { type: 'post', slug: 'not-yet', title: 'Not yet', contentAst: doc(text('Draft')) },
      otherAdmin.cookie,
    )
    made['header'] = await send(
      old,
      'POST',
      '/api/posts',
      {
        type: 'part',
        slug: 'header',
        title: 'Header',
        contentAst: doc(section(text('Top'))),
        ...published(),
      },
      admin,
    )

    const comment = await send<{ id: string }>(
      old,
      'POST',
      '/api/comments',
      {
        postId: made['post'].id,
        content: 'Lovely',
        authorName: 'Grace',
        authorEmail: 'grace@example.com',
      },
      '',
    )
    commentId = comment.id
    await send(old, 'PATCH', `/api/comments/${commentId}`, { status: 'approved' }, admin)
    const spam = await send<{ id: string }>(
      old,
      'POST',
      '/api/comments',
      {
        postId: made['post'].id,
        content: 'Buy now',
        authorName: 'Bot',
        authorEmail: 'bot@spam.test',
      },
      '',
    )
    spamId = spam.id
    await send(old, 'PATCH', `/api/comments/${spamId}`, { status: 'spam' }, admin)

    await send(
      old,
      'PUT',
      '/api/settings/site.general',
      {
        value: {
          title: 'The Old Site',
          tagline: 'By the sea',
          url: 'https://old.example',
          locale: 'en',
          direction: 'ltr',
          timezone: 'UTC',
          postsPerPage: 7,
        },
      },
      admin,
    )
    await send(
      old,
      'PUT',
      '/api/settings/site.reading',
      { value: { homePage: made['home'].id, postsPage: null } },
      admin,
    )
    await send(
      old,
      'PUT',
      '/api/settings/site.css',
      { value: { css: 'body { margin: 0 }' } },
      admin,
    )
    await send(
      old,
      'PUT',
      '/api/settings/nav.menus',
      {
        value: {
          primary: [
            {
              id: 'about',
              label: 'About',
              target: { kind: 'post', postId: made['child'].id },
              openInNewTab: false,
              children: [],
            },
          ],
        },
      },
      admin,
    )
    const { db, schema } = commonQueries(old.handle)
    await db
      .insert(schema.redirects)
      .values({ path: '/old-welcome', targetKind: 'post', targetId: made['home'].id, source: null })
  }, 60_000)

  afterAll(async () => {
    for (const server of [old, target, narrow]) await server?.stop()
    for (const dir of dirs) removeDir(dir)
  })

  test('only super admins may export', async () => {
    const editor = await old.userWithRole('editor')
    const refused = await old.request('/api/export/site', { headers: { cookie: editor.cookie } })
    expect(refused.status).toBe(403)
  })

  test('the export holds the site, and nothing private', async () => {
    const response = await old.request('/api/export/site', { headers: { cookie: admin } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="site-export-\d{4}-\d{2}-\d{2}\.json"$/,
    )
    const raw = await response.text()
    bundle = JSON.parse(raw) as Bundle
    expect(bundle.format).toBe(SITE_BUNDLE_FORMAT)
    expect(bundle.version).toBe(1)
    expect(bundle.site.url).toBe('https://old.example')
    // Plugins' settings and which plugins are on stay behind: they belong to this server.
    expect(Object.keys(bundle.settings).sort()).toEqual(BUNDLED)
    expect(bundle.posts.map((post) => post.id).sort()).toEqual(
      Object.values(made)
        .map((post) => post.id)
        .sort(),
    )
    expect(bundle.posts.find((post) => post.id === made['post']?.id)?.terms).toEqual([termId])
    expect(bundle.media).toHaveLength(1)
    // Spam stays behind, and so do the addresses and browsers people commented from.
    expect(bundle.comments.map((comment) => comment.id)).toEqual([commentId])
    expect(raw).not.toContain('ipAddress')
    expect(raw).not.toContain('userAgent')
    expect(raw).not.toMatch(/password/i)
    // Only the people with a byline, not every account.
    expect(bundle.users.map((user) => user['email']).sort()).toEqual(
      [ADMIN.email, 'author-1@example.com', 'super_admin-2@example.com'].sort(),
    )
    expect(bundle.redirects).toEqual([
      { path: '/old-welcome', targetKind: 'post', targetId: made['home']?.id },
    ])
  })

  test('brought into another site, it keeps every id, and its files follow', async () => {
    const actor = await adminOf(target)
    const report = await importSite(target.runtime, bundle, {
      fallbackAuthorId: actor,
      mediaFetcher: fromOld,
    })
    expect(report.source).toBe('site:https://old.example')
    expect(report.posts).toEqual({ imported: 6, existing: 0, skipped: 0 })
    expect(report.media).toEqual({ imported: 1, existing: 0, skipped: 0 })
    expect(report.comments).toEqual({ imported: 1, existing: 0, skipped: 0 })
    expect(report.terms.imported).toBe(1)
    expect(report.users).toEqual({ imported: 2, existing: 1, skipped: 0 })
    expect(report.redirects).toBe(1)
    expect([...report.settings].sort()).toEqual(BUNDLED)
    expect(report.notes.map((note) => note.message)).toContain(
      'Was a super admin on the old site, and is an editor here. Make them a super admin in Users if they should be one.',
    )

    const { db, schema } = commonQueries(target.handle)
    const [file] = await db.select().from(schema.media).where(eq(schema.media.id, mediaId))
    expect(file?.url.startsWith('http://new.test/media/')).toBe(true)
    expect(file?.altText).toBe('The harbour')

    const [home] = await db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.id, made['home']?.id ?? ''))
    const content = JSON.stringify(home?.contentAst)
    expect(content).toContain(file?.url ?? 'missing')
    expect(content).not.toContain(mediaUrl)
    expect(content).toContain('<b>Widget</b>')
    expect(home?.featuredImageId).toBe(mediaId)
    expect(home?.meta).toEqual({ css: '.welcome { color: teal }', seo: { ogImageId: mediaId } })
    // The saved section was there when the page was drawn.
    expect(home?.contentHtml).toContain('Join us')
    expect(home?.contentHtml).toContain('<iframe srcdoc=')

    const [child] = await db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.id, made['child']?.id ?? ''))
    expect(child?.parentId).toBe(made['home']?.id)
    const [draft] = await db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.id, made['draft']?.id ?? ''))
    expect(draft?.status).toBe('draft')

    const people = await db.select().from(schema.users)
    const byEmail = new Map(people.map((person) => [person.email, person]))
    expect(byEmail.get('author-1@example.com')?.role).toBe('author')
    expect(byEmail.get('super_admin-2@example.com')?.role).toBe('editor')
    const [post] = await db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.id, made['post']?.id ?? ''))
    expect(post?.authorId).toBe(byEmail.get('author-1@example.com')?.id)
    const links = await db
      .select()
      .from(schema.termRelationships)
      .where(eq(schema.termRelationships.postId, made['post']?.id ?? ''))
    expect(links.map((link) => link.termId)).toEqual([termId])
    const comments = await db.select().from(schema.comments)
    expect(comments.map((comment) => [comment.id, comment.status])).toEqual([
      [commentId, 'approved'],
    ])

    const settings = new Map(
      (await db.select().from(schema.settings)).map((row) => [row.key, row.value as Json]),
    )
    expect(settings.get('site.general')?.['title']).toBe('The Old Site')
    // The address stays this site's own.
    expect(settings.get('site.general')?.['url']).toBe('http://new.test')
    expect(settings.get('site.reading')).toEqual({ homePage: made['home']?.id, postsPage: null })
    expect(settings.get('site.css')).toEqual({ css: 'body { margin: 0 }' })

    // The site shows it as the old one did: its home page, menu and CSS.
    const front = await target.request('/api/site/page?path=%2F')
    expect(front.status).toBe(200)
    const shown = (await front.json()) as {
      customCss: string
      route: { kind: string; post?: { title: string } }
      menus: Record<string, Json[]>
    }
    expect(shown.route.post?.title).toBe('Welcome')
    expect(shown.customCss).toBe('body { margin: 0 }\n.welcome { color: teal }')
    expect(shown.menus['primary']?.[0]?.['label']).toBe('About')
  }, 30_000)

  test('brought in again, nothing is added twice', async () => {
    const report: ImportReport = await importSite(target.runtime, bundle, {
      fallbackAuthorId: await adminOf(target),
      mediaFetcher: fromOld,
    })
    expect(report.posts).toEqual({ imported: 0, existing: 6, skipped: 0 })
    expect(report.media).toEqual({ imported: 0, existing: 1, skipped: 0 })
    expect(report.comments).toEqual({ imported: 0, existing: 1, skipped: 0 })
    expect(report.users).toEqual({ imported: 0, existing: 3, skipped: 0 })
    expect(report.terms).toEqual({ imported: 0, existing: bundle.terms.length, skipped: 0 })
    expect(report.skipped['Old addresses this site already redirects']).toBe(1)
  }, 30_000)

  test('brought in by someone who can’t add code, the code stays behind', async () => {
    const editor = await narrow.userWithRole('editor')
    const report = await importSite(narrow.runtime, bundle, {
      fallbackAuthorId: editor.id,
      includeMedia: false,
    })
    const { db, schema } = commonQueries(narrow.handle)
    const [home] = await db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.id, made['home']?.id ?? ''))
    expect(JSON.stringify(home?.contentAst)).not.toContain('Widget')
    expect(home?.meta).toEqual({ seo: {} })
    const [css] = await db.select().from(schema.settings).where(eq(schema.settings.key, 'site.css'))
    // As the site was set up: empty.
    expect(css?.value).toEqual({ css: '' })
    const messages = report.notes.map((note) => note.message)
    expect(report.settings).not.toContain('site.css')
    expect(messages).toContain('Its code was left out: only a super admin can add code.')
    expect(messages).toContain('The site’s CSS was left out: only a super admin can add code.')
    // Without the files, pages still point at the old site's, and its header stays this site's own.
    expect(report.media.skipped).toBe(1)
    expect(home?.featuredImageId).toBeNull()
    expect(JSON.stringify(home?.contentAst)).toContain(mediaUrl)
  }, 30_000)

  test('a site that has its own header keeps it', async () => {
    const report = await importSite(
      narrow.runtime,
      {
        ...bundle,
        posts: bundle.posts.map((post) =>
          post.type === 'part' ? { ...post, id: `01K${'A'.repeat(23)}` } : post,
        ),
      },
      { fallbackAuthorId: await adminOf(narrow), includeMedia: false, includeSettings: false },
    )
    expect(report.skipped['Headers, footers and templates this site already has its own of']).toBe(
      1,
    )
    expect(report.settings).toEqual([])
  }, 30_000)

  describe('through the API', () => {
    const upload = (cookie: string, file: File, fields: Record<string, string> = {}) => {
      const form = new FormData()
      form.append('file', file)
      for (const [key, value] of Object.entries(fields)) form.append(key, value)
      return target.request('/api/import/site', {
        method: 'POST',
        headers: { cookie },
        body: form,
      })
    }
    const events = async (response: Response) =>
      (await response.text())
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as ImportEvent)

    test('only super admins may import', async () => {
      const editor = await target.userWithRole('editor')
      const response = await upload(
        editor.cookie,
        new File([JSON.stringify(bundle)], 'site.json', { type: 'application/json' }),
      )
      expect(response.status).toBe(403)
    })

    test('a file that isn’t JSON is refused at once', async () => {
      const cookie = await target.signIn(ADMIN.email, ADMIN.password)
      const response = await upload(cookie, new File(['<rss/>'], 'feed.xml', { type: 'text/xml' }))
      expect(response.status).toBe(400)
      const body = (await response.json()) as { error: { code: string; message: string } }
      expect(body.error.code).toBe('invalid_export')
    })

    test('JSON that isn’t a site export says so', async () => {
      const cookie = await target.signIn(ADMIN.email, ADMIN.password)
      const response = await upload(
        cookie,
        new File(['{"posts":[]}'], 'other.json', { type: 'application/json' }),
      )
      expect(response.status).toBe(200)
      const last = (await events(response)).at(-1)
      expect(last).toEqual({
        type: 'error',
        message:
          'This isn’t a site export from Funa CMS. Export it under Import and export on the old site, and choose that file.',
      })
    })

    test('a site export streams its progress, then the report', async () => {
      const cookie = await target.signIn(ADMIN.email, ADMIN.password)
      const response = await upload(
        cookie,
        new File([JSON.stringify(bundle)], 'site.json', { type: 'application/json' }),
        { media: 'false', settings: 'false' },
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('application/x-ndjson')
      const last = (await events(response)).at(-1)
      expect(last?.type).toBe('done')
      const report = (last as { report: ImportReport }).report
      expect(report.posts.existing).toBe(6)
      expect(report.settings).toEqual([])
    })
  })
})
