import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/** What the admin's comment queue and taxonomy screens rely on. */
describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let author = ''

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    author = (await server.userWithRole('author')).cookie
  })
  afterAll(() => server.stop())

  const send = async (method: string, path: string, cookie: string | null, body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const publish = async (title: string) => {
    const response = await send('POST', '/api/posts', admin, {
      type: 'post',
      slug: newId().toLowerCase(),
      title,
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: '2020-01-01T00:00:00Z',
    })
    return (await response.json()) as { id: string }
  }

  const guestComment = (postId: string) =>
    send('POST', '/api/comments', null, {
      postId,
      content: `Comment ${newId()}`,
      authorName: 'Guest',
      authorEmail: 'guest@example.com',
    })

  test('the queue shows each comment’s post title', async () => {
    const title = `Commented ${newId().slice(-6)}`
    const post = await publish(title)
    expect((await guestComment(post.id)).status).toBe(201)
    const response = await send('GET', `/api/comments?post=${post.id}`, admin)
    const { items } = (await response.json()) as { items: { postTitle: string; status: string }[] }
    expect(items.map((item) => [item.postTitle, item.status])).toEqual([[title, 'pending']])
  })

  test('counts per status, for the whole site or one post, for moderators only', async () => {
    const post = await publish('Counted')
    for (let index = 0; index < 3; index += 1) await guestComment(post.id)
    const queue = (await (await send('GET', `/api/comments?post=${post.id}`, admin)).json()) as {
      items: { id: string }[]
    }
    const [first, second] = queue.items
    await send('PATCH', `/api/comments/${first?.id}`, admin, { status: 'approved' })
    await send('PATCH', `/api/comments/${second?.id}`, admin, { status: 'spam' })

    const forPost = await send('GET', `/api/comments/counts?post=${post.id}`, admin)
    expect(await forPost.json()).toEqual({ pending: 1, approved: 1, spam: 1, trash: 0 })
    const all = (await (await send('GET', '/api/comments/counts', admin)).json()) as Record<
      string,
      number
    >
    expect(all['pending']).toBeGreaterThanOrEqual(1)
    expect(Object.keys(all).sort()).toEqual(['approved', 'pending', 'spam', 'trash'])

    expect((await send('GET', '/api/comments/counts', author)).status).toBe(403)
    expect((await send('GET', '/api/comments/counts', null)).status).toBe(401)
  })

  test('taxonomies say whether they can be deleted', async () => {
    const created = await send('POST', '/api/taxonomies', admin, {
      slug: `genre-${newId().slice(-6).toLowerCase()}`,
      name: 'Genre',
      postTypes: ['post'],
    })
    expect(created.status).toBe(201)
    const { slug } = (await created.json()) as { slug: string }

    const { items } = (await (await send('GET', '/api/taxonomies', null)).json()) as {
      items: { slug: string; protected: boolean }[]
    }
    const flag = (s: string) => items.find((item) => item.slug === s)?.protected
    expect([flag('category'), flag('tag'), flag(slug)]).toEqual([true, true, false])
    const one = (await (await send('GET', `/api/taxonomies/${slug}`, null)).json()) as {
      protected: boolean
    }
    expect(one.protected).toBe(false)
    expect((await send('DELETE', '/api/taxonomies/category', admin)).status).toBe(409)
    expect((await send('DELETE', `/api/taxonomies/${slug}`, admin)).status).toBe(204)
  })
})
