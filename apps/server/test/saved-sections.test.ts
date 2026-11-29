import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { createMemoryStore } from '../src/cache/store'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * Sections saved to use again. Kept in sync, a page shows whatever the saved one holds now: changing
 * it draws every page using it again, and it can't be deleted while it's in use.
 */
type Json = Record<string, unknown>
const text = (value: string) => ({ type: 'text', text: value })
const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] })
const section = (...content: Json[]) => ({ type: 'section', attrs: {}, content })
const doc = (...content: Json[]) => ({ type: 'doc', content })
const reference = (ref: string) => ({ type: 'savedSection', attrs: { ref } })
const now = () => new Date(Date.now() - 1000).toISOString()
const published = () => ({ status: 'published', publishedAt: now() })

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let contributor = ''
  let author = ''

  const call = (method: string, path: string, cookie: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const send = async <T = Json>(method: string, path: string, body?: unknown, cookie = admin) => {
    const response = await call(method, path, cookie, body)
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  type Saved = { id: string; version: number; contentHtml: string; updatedAt: string }
  const create = (fields: Json, cookie = admin) =>
    send<Saved>('POST', '/api/posts', { type: 'page', meta: {}, ...fields }, cookie)
  const get = (id: string) => send<Saved>('GET', `/api/posts/${id}`)
  const update = async (id: string, fields: Json) =>
    send<Saved>('PATCH', `/api/posts/${id}`, { version: (await get(id)).version, ...fields })
  const site = async (path: string) =>
    (await (
      await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    ).json()) as SitePage

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 } },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    contributor = (await server.userWithRole('contributor')).cookie
    author = (await server.userWithRole('author')).cookie
  }, 60_000)
  afterAll(async () => {
    await server?.stop()
  })

  let saved = { id: '' }
  let page = { id: '' }

  test('saving one is for those who may publish', async () => {
    const refused = await call('POST', '/api/posts', contributor, {
      type: 'pattern',
      slug: 'contributors-own',
      title: 'Mine',
      contentAst: doc(section(paragraph('Hi'))),
      meta: {},
    })
    expect(refused.status).toBe(403)
    const allowed = await create(
      {
        type: 'pattern',
        slug: 'authors-own',
        title: 'Author’s',
        contentAst: doc(section(paragraph('Hi'))),
        meta: { synced: false },
        ...published(),
      },
      author,
    )
    expect(allowed.id).toBeTruthy()
  })

  test('kept in sync, a page shows what it holds, and has no address of its own', async () => {
    saved = await create({
      type: 'pattern',
      slug: 'opening-hours',
      title: 'Opening hours',
      contentAst: doc(section(paragraph('Open nine to five.'))),
      meta: { synced: true },
      ...published(),
    })
    expect((await send<{ path: string | null }>('GET', `/api/posts/${saved.id}`)).path).toBeNull()
    page = await create({
      slug: 'visit',
      title: 'Visit',
      contentAst: doc(section(paragraph('Come and see us.')), reference(saved.id)),
      ...published(),
    })
    const html = (await get(page.id)).contentHtml
    expect(html).toContain('<p>Come and see us.</p>')
    expect(html).toContain('<p>Open nine to five.</p>')
    // Its sections sit among the page's own, not in a narrow band of text.
    expect(html).not.toContain('of-flow')
    const shown = await site('/visit')
    expect((shown.route as { post: { designed: boolean } }).post.designed).toBe(true)
  })

  test('changing it draws every page using it again, keeping their versions, and the cache follows', async () => {
    const before = await get(page.id)
    await site('/visit')
    // Read as a visitor, so it's cached under the page's own tag.
    const anonymous = async () =>
      ((await (await server.request(`/api/posts/${page.id}`)).json()) as Saved).contentHtml
    expect(await anonymous()).toContain('nine to five')
    await update(saved.id, { contentAst: doc(section(paragraph('Open nine to six.'))) })
    const after = await get(page.id)
    expect(after.contentHtml).toContain('<p>Open nine to six.</p>')
    expect(after.contentHtml).not.toContain('nine to five')
    expect(after.version).toBe(before.version)
    expect(after.updatedAt).toBe(before.updatedAt)
    const shown = (await site('/visit')).route as { post: { contentHtml: string } }
    expect(shown.post.contentHtml).toContain('nine to six')
    expect(await anonymous()).toContain('nine to six')
  })

  test('set back to a draft or archived, it stops showing; published again, it’s back', async () => {
    const anonymous = async () =>
      ((await (await server.request(`/api/posts/${page.id}`)).json()) as Saved).contentHtml
    expect(await anonymous()).toContain('nine to six')
    for (const status of ['draft', 'archived'] as const) {
      await update(saved.id, { status })
      expect((await get(page.id)).contentHtml).not.toContain('nine to six')
      expect(await anonymous()).not.toContain('nine to six')
      const shown = (await site('/visit')).route as { post: { contentHtml: string } }
      expect(shown.post.contentHtml).not.toContain('nine to six')
      expect(shown.post.contentHtml).toContain('Come and see us.')
      await update(saved.id, published())
      expect(await anonymous()).toContain('nine to six')
    }
  })

  test('set back to a draft or archived, it stops showing; published again, it’s back', async () => {
    const anonymous = async () =>
      ((await (await server.request(`/api/posts/${page.id}`)).json()) as Saved).contentHtml
    expect(await anonymous()).toContain('nine to six')
    for (const status of ['draft', 'archived'] as const) {
      await update(saved.id, { status })
      expect((await get(page.id)).contentHtml).not.toContain('nine to six')
      expect(await anonymous()).not.toContain('nine to six')
      const shown = (await site('/visit')).route as { post: { contentHtml: string } }
      expect(shown.post.contentHtml).not.toContain('nine to six')
      expect(shown.post.contentHtml).toContain('Come and see us.')
      await update(saved.id, published())
      expect(await anonymous()).toContain('nine to six')
    }
  })

  test('restoring an earlier version of it does the same', async () => {
    const revisions = await send<{ items: { version: number }[] }>(
      'GET',
      `/api/posts/${saved.id}/revisions`,
    )
    const first = Math.min(...revisions.items.map((revision) => revision.version))
    await send('POST', `/api/posts/${saved.id}/revisions/${first}/restore`, {
      version: (await get(saved.id)).version,
    })
    expect((await get(page.id)).contentHtml).toContain('nine to five')
  })

  test('a header showing it follows it too', async () => {
    await create({
      type: 'part',
      slug: 'header',
      title: 'Header',
      contentAst: doc(reference(saved.id)),
      ...published(),
    })
    expect((await site('/')).parts.header).toContain('Open nine to five.')
    await update(saved.id, { contentAst: doc(section(paragraph('Closed on Sundays.'))) })
    expect((await site('/')).parts.header).toContain('Closed on Sundays.')
  })

  test('it can’t hold another kept in sync, and a reference to anything else shows nothing', async () => {
    const nested = await call('POST', '/api/posts', admin, {
      type: 'pattern',
      slug: 'nested',
      title: 'Nested',
      contentAst: doc(reference(saved.id)),
      meta: {},
    })
    expect(nested.status).toBe(400)
    expect(((await nested.json()) as { error: { code: string } }).error.code).toBe(
      'saved_section_nested',
    )
    const elsewhere = await create({
      slug: 'points-at-a-page',
      title: 'Points at a page',
      contentAst: doc(reference(page.id), reference('not-an-id')),
    })
    expect((await get(elsewhere.id)).contentHtml).toBe('')
  })

  test('it can’t be deleted while in use; once each page has a copy instead, it can', async () => {
    const refused = await call('DELETE', `/api/posts/${saved.id}`, admin)
    expect(refused.status).toBe(409)
    const body = (await refused.json()) as {
      error: { code: string; details: { posts: { id: string }[] } }
    }
    expect(body.error.code).toBe('saved_section_in_use')
    expect(body.error.details.posts.map((post) => post.id).sort()).toEqual(
      [
        page.id,
        (await send<{ items: { id: string }[] }>('GET', '/api/posts?type=part')).items[0]?.id ?? '',
      ].sort(),
    )

    // A page that only mentions it in its words doesn't use it.
    await create({
      slug: 'mentions-it',
      title: 'Mentions it',
      contentAst: doc(section(paragraph(`The saved section ${saved.id} is handy.`))),
    })
    await update(page.id, { contentAst: doc(section(paragraph('A copy, now the page’s own.'))) })
    const parts = await send<{ items: { id: string }[] }>('GET', '/api/posts?type=part')
    await update(parts.items[0]?.id ?? '', { contentAst: doc(section(paragraph('Header'))) })
    await send('DELETE', `/api/posts/${saved.id}`)
    expect((await call('GET', `/api/posts/${saved.id}`, admin)).status).toBe(404)
  })
})
