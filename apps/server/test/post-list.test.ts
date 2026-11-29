import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { createMemoryStore } from '../src/cache/store'
import { ADMIN, startTestServer, type TestServer } from './helpers'

const LONG_AGO = '2020-01-02T03:04:05.678Z'

/** What the admin's post screens rely on: post types, title search and author names. */
describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let author: { id: string; cookie: string }

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { cache: { store: createMemoryStore({ maxBytes: 4 * 1024 * 1024 }), ttlSeconds: 3600 } },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    author = await server.userWithRole('author')
  })
  afterAll(() => server.stop())

  const publish = async (
    cookie: string,
    title: string,
    overrides: Record<string, unknown> = {},
  ) => {
    const response = await server.postJson(
      '/api/posts',
      {
        type: 'post',
        slug: newId().toLowerCase(),
        title,
        contentAst: { type: 'doc', content: [] },
        status: 'published',
        publishedAt: LONG_AGO,
        ...overrides,
      },
      { headers: { cookie } },
    )
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as { id: string }
  }

  const list = async (query: string, cookie?: string) => {
    const response = await server.request(`/api/posts?${query}`, {
      headers: cookie ? { cookie } : {},
    })
    expect(response.status).toBe(200)
    return ((await response.json()) as { items: { id: string; authorName: string }[] }).items
  }

  test('post types are listed for signed-in users, with their labels and features', async () => {
    expect((await server.request('/api/post-types')).status).toBe(401)
    const response = await server.request('/api/post-types', { headers: { cookie: author.cookie } })
    const { items } = (await response.json()) as {
      items: {
        slug: string
        labels: { plural: string }
        hierarchical: boolean
        supports: string[]
      }[]
    }
    const post = items.find((item) => item.slug === 'post')
    const page = items.find((item) => item.slug === 'page')
    expect(post?.labels.plural).toBe('Posts')
    expect(post?.supports).toContain('comments')
    expect(page?.hierarchical).toBe(true)
    expect(Object.keys(post ?? {})).not.toContain('meta')
  })

  test('titles can be searched, with wildcards taken literally', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const apple = await publish(admin, `Apple pie ${tag}`)
    const percent = await publish(admin, `100% juice ${tag}`)
    await publish(admin, `Banana bread ${tag}`)

    expect((await list(`search=APPLE%20PIE%20${tag}`)).map((p) => p.id)).toEqual([apple.id])
    expect((await list(`search=${encodeURIComponent(`100% j`)}`)).map((p) => p.id)).toEqual([
      percent.id,
    ])
    expect(await list(`search=${encodeURIComponent('_pple pie ')}${tag}`)).toEqual([])
    expect((await server.request('/api/posts?search=')).status).toBe(400)
  })

  test('rows carry the author’s name, which follows a rename', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const post = await publish(author.cookie, `Byline ${tag}`)
    const before = await list(`search=${tag}`)
    expect(before.map((p) => [p.id, p.authorName])).toEqual([[post.id, 'author']])

    const renamed = await server.request(`/api/users/${author.id}`, {
      method: 'PATCH',
      headers: { cookie: admin, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Author' }),
    })
    expect(renamed.status).toBe(200)
    expect((await list(`search=${tag}`)).map((p) => p.authorName)).toEqual(['Renamed Author'])
  })
})
