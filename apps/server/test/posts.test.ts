import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { HookAbortError } from '@funa-cms/core-sdk'
import type { Post } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { type AstDoc, newId, type Role } from '@funa-cms/shared'
import { and, asc, eq } from 'drizzle-orm'
import { hc } from 'hono/client'
import { z } from 'zod'
import type { AppType } from '../src/app'
import { startTestServer, type TestServer } from './helpers'

const para = (text: string): AstDoc['content'][number] => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
})
const doc = (...text: string[]): AstDoc => ({ type: 'doc', content: text.map(para) })

const LONG_AGO = '2020-01-02T03:04:05.678Z'
const slug = () => newId().toLowerCase()

type Json = Record<string, unknown>

/** Waits for hook work, which runs in the background after the response. */
async function eventually(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Condition was not met in time')
    await Bun.sleep(5)
  }
}

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  const users = {} as Record<Role, { id: string; cookie: string }>
  const asAuthorTwo = { id: '', cookie: '' }

  const send = (method: string, path: string, role: Role | 'anon' | 'author2', body?: unknown) => {
    const cookie =
      role === 'anon' ? undefined : role === 'author2' ? asAuthorTwo.cookie : users[role].cookie
    return server.request(path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }

  const create = async (role: Role | 'author2', overrides: Json = {}): Promise<Post & Json> => {
    const response = await send('POST', '/api/posts', role, {
      type: 'post',
      slug: slug(),
      title: 'Hello',
      contentAst: doc('Body'),
      ...overrides,
    })
    if (response.status !== 201) {
      throw new Error(`Create failed: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as Post & Json
  }

  const published = { status: 'published', publishedAt: LONG_AGO }

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    for (const role of ['super_admin', 'editor', 'author', 'contributor', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
    Object.assign(asAuthorTwo, await server.userWithRole('author'))
    server.runtime.content.registerPostType({
      slug: 'event',
      labels: { singular: 'Event', plural: 'Events' },
      meta: { startsAt: z.iso.datetime() },
    })
    server.runtime.content.extendPostMeta('post', { rating: z.number().optional() })
  }, 60_000)

  afterAll(() => server.stop())

  describe('creating', () => {
    test('stores the document, renders it, and starts at version 1', async () => {
      const post = await create('author', { contentAst: doc('Hello <world>') })
      expect(post.version).toBe(1)
      expect(post.authorId).toBe(users.author.id)
      expect(post.status).toBe('draft')
      expect(post.contentHtml).toBe('<p>Hello &lt;world&gt;</p>')
      expect(post.contentAst).toEqual(doc('Hello <world>'))
    })

    test('writes the first revision in the same step, as a full snapshot', async () => {
      const post = await create('author')
      const { db, schema } = commonQueries(server.handle)
      const rows = await db
        .select()
        .from(schema.revisions)
        .where(eq(schema.revisions.postId, post.id))
      expect(rows.map((row) => [row.version, row.kind])).toEqual([[1, 'snapshot']])
    })

    test.each([
      ['anon', 401],
      ['subscriber', 403],
    ] as const)('%s gets %d', async (role, status) => {
      const response = await send('POST', '/api/posts', role, {
        type: 'post',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
      })
      expect(response.status).toBe(status)
    })

    test('a contributor may draft but not publish, and an author may do both', async () => {
      expect((await create('contributor')).status).toBe('draft')
      const refused = await send('POST', '/api/posts', 'contributor', {
        type: 'post',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
        ...published,
      })
      expect(refused.status).toBe(403)
      expect((await create('author', published)).status).toBe('published')
    })

    test.each<[string, Json, string]>([
      ['raw HTML content', { contentAst: '<p>hi</p>' }, 'invalid_request'],
      ['a forged author', { authorId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, 'invalid_request'],
      ['a forged version', { version: 99 }, 'invalid_request'],
      ['pre-rendered HTML', { contentHtml: '<script>' }, 'invalid_request'],
      ['an unknown post type', { type: 'nope' }, 'unknown_post_type'],
      ['published with no date', { status: 'published' }, 'invalid_request'],
      [
        'published in the future',
        { status: 'published', publishedAt: '2999-01-01T00:00:00Z' },
        'published_at_in_future',
      ],
      [
        'scheduled in the past',
        { status: 'scheduled', publishedAt: LONG_AGO },
        'scheduled_at_in_past',
      ],
      [
        'a missing image',
        { featuredImageId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
        'featured_image_not_found',
      ],
      ['a parent on a flat type', { parentId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, 'not_hierarchical'],
      ['a bad slug', { slug: 'Has Spaces' }, 'invalid_request'],
    ])('refuses %s', async (_label, overrides, code) => {
      const response = await send('POST', '/api/posts', 'editor', {
        type: 'post',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
        ...overrides,
      })
      expect(response.status).toBeGreaterThanOrEqual(400)
      expect(response.status).toBeLessThan(500)
      expect(await errorCode(response)).toBe(code)
    })

    test('a duplicate slug gets a clear conflict, and writes no orphan revision', async () => {
      const taken = slug()
      await create('author', { slug: taken })
      const { db, schema } = commonQueries(server.handle)
      const before = (await db.select().from(schema.revisions)).length

      const response = await send('POST', '/api/posts', 'author', {
        type: 'post',
        slug: taken,
        title: 'x',
        contentAst: doc('x'),
      })

      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('slug_taken')
      expect((await db.select().from(schema.revisions)).length).toBe(before)
    })

    test('a post title that looks like a database error is just a title', async () => {
      const title = 'UNIQUE constraint failed: posts.slug'
      expect((await create('author', { title })).title).toBe(title)
    })

    test('the same slug is fine on another type, and non-Latin slugs work', async () => {
      const shared = slug()
      await create('author', { slug: shared })
      expect((await create('author', { slug: shared, type: 'page' })).type).toBe('page')
      expect((await create('author', { slug: `مرحبا-${shared}` })).slug).toBe(`مرحبا-${shared}`)
    })
  })

  describe('rendering is safe', () => {
    test('a javascript: link saved through the API loses its link', async () => {
      const post = await create('author', {
        contentAst: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'click',
                  marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                },
              ],
            },
          ],
        },
      })
      expect(post.contentHtml).toBe('<p>click</p>')
    })

    test('markup in text and attributes stays inert', async () => {
      const post = await create('author', {
        contentAst: {
          type: 'doc',
          content: [
            para('<script>alert(1)</script>'),
            { type: 'image', attrs: { src: '/a.png', alt: '"><script>alert(2)</script>' } },
          ],
        },
      })
      expect(post.contentHtml).not.toContain('<script')
    })
  })

  describe('custom post types', () => {
    const event = (meta: Json) => ({ type: 'event', meta })

    test('their meta rules are enforced', async () => {
      const refused = await send('POST', '/api/posts', 'author', {
        ...event({ startsAt: 'tomorrow' }),
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
      })
      expect(refused.status).toBe(400)

      const missing = await send('POST', '/api/posts', 'author', {
        type: 'event',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
      })
      expect(missing.status).toBe(400)

      const post = await create('author', event({ startsAt: '2026-01-01T00:00:00Z' }))
      expect(post.meta).toEqual({ startsAt: '2026-01-01T00:00:00Z' })
    })

    test('plugin meta fields are validated on updates too', async () => {
      const post = await create('author')
      const refused = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        meta: { rating: 'five' },
      })
      expect(refused.status).toBe(400)
      const saved = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        meta: { rating: 5, fromDisabledPlugin: true },
      })
      expect(((await saved.json()) as Post).meta).toEqual({ rating: 5, fromDisabledPlugin: true })
    })

    test('pages can nest, but not in a loop', async () => {
      const page = (overrides: Json = {}) => create('author', { type: 'page', ...overrides })
      const top = await page()
      const middle = await page({ parentId: top.id })
      const leaf = await page({ parentId: middle.id })
      expect(leaf.parentId).toBe(middle.id)

      const toSelf = await send('PATCH', `/api/posts/${top.id}`, 'author', {
        version: 1,
        parentId: top.id,
      })
      expect(await errorCode(toSelf)).toBe('parent_cycle')

      const toDescendant = await send('PATCH', `/api/posts/${top.id}`, 'author', {
        version: 1,
        parentId: leaf.id,
      })
      expect(toDescendant.status).toBe(400)
      expect(await errorCode(toDescendant)).toBe('parent_cycle')
    })

    test('a parent must exist and be the same type', async () => {
      const post = await create('author')
      const wrongType = await send('POST', '/api/posts', 'author', {
        type: 'page',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
        parentId: post.id,
      })
      expect(await errorCode(wrongType)).toBe('parent_wrong_type')

      const missing = await send('POST', '/api/posts', 'author', {
        type: 'page',
        slug: slug(),
        title: 'x',
        contentAst: doc('x'),
        parentId: newId(),
      })
      expect(await errorCode(missing)).toBe('parent_not_found')
    })
  })

  describe('updating', () => {
    test('bumps the version and re-renders', async () => {
      const post = await create('author')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        contentAst: doc('Changed'),
      })
      expect(response.status).toBe(200)
      const saved = (await response.json()) as Post
      expect(saved.version).toBe(2)
      expect(saved.contentHtml).toBe('<p>Changed</p>')
      expect(saved.title).toBe('Hello')

      const stored = (await (await send('GET', `/api/posts/${post.id}`, 'author')).json()) as Post
      expect(stored).toEqual(saved)
    })

    test('a stale version is refused, and says what the current one is', async () => {
      const post = await create('author')
      await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 1, title: 'First' })

      const stale = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        title: 'Overwrites',
      })

      expect(stale.status).toBe(409)
      const body = (await stale.json()) as { error: { code: string; details: Json } }
      expect(body.error.code).toBe('version_conflict')
      expect(body.error.details['currentVersion']).toBe(2)
      const stored = (await (await send('GET', `/api/posts/${post.id}`, 'author')).json()) as Post
      expect(stored.title).toBe('First')
    })

    test('of many simultaneous saves, exactly one wins and none are half-written', async () => {
      const post = await create('author')
      const responses = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          send('PATCH', `/api/posts/${post.id}`, 'author', { version: 1, title: `Writer ${i}` }),
        ),
      )
      const statuses = responses.map((response) => response.status)
      expect(statuses.filter((status) => status === 200).length).toBe(1)
      expect(statuses.filter((status) => status === 409).length).toBe(5)

      const stored = (await (await send('GET', `/api/posts/${post.id}`, 'author')).json()) as Post
      expect(stored.version).toBe(2)

      const { db, schema } = commonQueries(server.handle)
      const rows = await db
        .select({ version: schema.revisions.version, title: schema.revisions.title })
        .from(schema.revisions)
        .where(eq(schema.revisions.postId, post.id))
        .orderBy(asc(schema.revisions.version))
      expect(rows.map((row) => row.version)).toEqual([1, 2])
      // The history must agree with the post about who won.
      expect(rows[1]?.title).toBe(stored.title)
    })

    test('taking a slug that is in use is refused, and leaves the version alone', async () => {
      const taken = slug()
      await create('author', { slug: taken })
      const post = await create('author')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        slug: taken,
      })
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('slug_taken')

      const { db, schema } = commonQueries(server.handle)
      const rows = await db
        .select()
        .from(schema.revisions)
        .where(eq(schema.revisions.postId, post.id))
      expect(rows.length).toBe(1)
    })

    test.each<[string, Json]>([
      ['the post type', { type: 'page' }],
      ['the author', { authorId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }],
      ['the rendered HTML', { contentHtml: '<script>' }],
    ])('cannot change %s', async (_label, change) => {
      const post = await create('author')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'editor', {
        version: 1,
        ...change,
      })
      expect(response.status).toBe(400)
    })

    test('a version is required', async () => {
      const post = await create('author')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', { title: 'x' })
      expect(response.status).toBe(400)
    })

    test('an overdue scheduled post can still be edited', async () => {
      const post = await create('author', {
        status: 'scheduled',
        publishedAt: new Date(Date.now() + 60_000).toISOString(),
      })
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.posts)
        .set({ publishedAt: new Date(LONG_AGO) })
        .where(eq(schema.posts.id, post.id))
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        title: 'Still editable',
      })
      expect(response.status).toBe(200)
    })
  })

  describe('permissions', () => {
    const patchAs = (role: Role | 'author2', post: Post) =>
      send('PATCH', `/api/posts/${post.id}`, role, { version: post.version, title: 'Edited' })

    test('editors can change anyone’s post', async () => {
      const post = await create('author', published)
      expect((await patchAs('editor', post)).status).toBe(200)
    })

    test('an author can’t edit a colleague’s published post', async () => {
      const post = await create('author', published)
      expect((await patchAs('author2', post)).status).toBe(403)
    })

    test('someone else’s draft looks like it doesn’t exist', async () => {
      const post = await create('author')
      expect((await patchAs('author2', post)).status).toBe(404)
      expect((await send('GET', `/api/posts/${post.id}`, 'author2')).status).toBe(404)
      expect((await send('GET', `/api/posts/${post.id}`, 'anon')).status).toBe(404)
      expect((await send('DELETE', `/api/posts/${post.id}`, 'author2')).status).toBe(404)
    })

    test('a contributor loses access once their post leaves draft', async () => {
      const post = await create('contributor')
      expect((await patchAs('contributor', post)).status).toBe(200)

      const publish = await send('PATCH', `/api/posts/${post.id}`, 'editor', {
        version: 2,
        ...published,
      })
      expect(publish.status).toBe(200)

      const locked = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 3,
        title: 'x',
      })
      expect(locked.status).toBe(403)
      expect((await send('DELETE', `/api/posts/${post.id}`, 'contributor')).status).toBe(403)
    })

    test.each<[string, Json]>([
      ['publish', published],
      ['archive', { status: 'archived' }],
      ['schedule', { status: 'scheduled', publishedAt: '2999-01-01T00:00:00Z' }],
    ])('a contributor can’t %s their own draft', async (_label, change) => {
      const post = await create('contributor')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 1,
        ...change,
      })
      expect(response.status).toBe(403)
    })

    test('a contributor can submit for review, and keep editing until an editor acts', async () => {
      const post = await create('contributor')
      const submitted = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 1,
        status: 'pending',
      })
      expect(submitted.status).toBe(200)
      expect(((await submitted.json()) as Post).status).toBe('pending')

      const edited = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 2,
        title: 'Better title',
      })
      expect(edited.status).toBe(200)

      const backToDraft = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 3,
        status: 'draft',
      })
      expect(backToDraft.status).toBe(200)
    })

    test('a contributor can submit straight away, but still not publish from review', async () => {
      const post = await create('contributor', { status: 'pending' })
      expect(post.status).toBe('pending')
      const refused = await send('PATCH', `/api/posts/${post.id}`, 'contributor', {
        version: 1,
        ...published,
      })
      expect(refused.status).toBe(403)
    })

    test('editors see the review queue, and visitors and colleagues don’t', async () => {
      const type = 'reviewed'
      server.runtime.content.registerPostType({
        slug: type,
        labels: { singular: 'R', plural: 'Rs' },
      })
      const post = await create('contributor', { type, status: 'pending' })
      const queue = async (role: Role | 'anon' | 'author2') =>
        send('GET', `/api/posts?type=${type}&status=pending&order=updated`, role)

      const asEditor = (await (await queue('editor')).json()) as { items: { id: string }[] }
      expect(asEditor.items.map((item) => item.id)).toEqual([post.id])
      expect((await queue('anon')).status).toBe(401)
      const asColleague = (await (await queue('author2')).json()) as { items: unknown[] }
      expect(asColleague.items).toEqual([])
      expect((await send('GET', `/api/posts/${post.id}`, 'anon')).status).toBe(404)
    })

    test('submitting tells plugins once, so they can notify an editor', async () => {
      const submitted: number[] = []
      const remove = server.runtime.hooks.addAction('post:onSubmit', ({ post }) => {
        submitted.push(post.version)
      })
      try {
        const post = await create('contributor', { status: 'pending' })
        await eventually(() => submitted.length === 1)
        await send('PATCH', `/api/posts/${post.id}`, 'contributor', { version: 1, title: 'Edit' })
        await Bun.sleep(20)
        expect(submitted).toEqual([1])
      } finally {
        remove()
      }
    })

    test('null characters are refused on every engine, rather than crashing on Postgres', async () => {
      const bad: Json[] = [
        { title: 'bad\u0000title' },
        { contentAst: doc('bad\u0000text') },
        { meta: { fromPlugin: 'bad\u0000value' } },
      ]
      for (const change of bad) {
        const response = await send('POST', '/api/posts', 'author', {
          type: 'post',
          slug: slug(),
          title: 'x',
          contentAst: doc('x'),
          ...change,
        })
        expect(response.status).toBe(400)
      }
    })

    test('nothing can be published with no date, even with permission', async () => {
      const post = await create('author')
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        status: 'published',
        publishedAt: null,
      })
      expect(response.status).toBe(400)
    })

    test('unpublishing can’t leave a post published with its date removed', async () => {
      const post = await create('author', published)
      const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        publishedAt: null,
      })
      expect(response.status).toBe(400)
    })
  })

  describe('plugin hooks', () => {
    test('a filter can change the content, and the stored result reflects it', async () => {
      const remove = server.runtime.hooks.addFilter('post:beforeSave', (draft) => ({
        ...draft,
        title: `${draft.title}!`,
      }))
      try {
        const post = await create('author', { title: 'Loud' })
        expect(post.title).toBe('Loud!')
        const stored = (await (await send('GET', `/api/posts/${post.id}`, 'author')).json()) as Post
        expect(stored.title).toBe('Loud!')
      } finally {
        remove()
      }
    })

    test('render filters shape the HTML', async () => {
      const removeBefore = server.runtime.hooks.addFilter('post:beforeRender', (ast) => ({
        ...ast,
        content: [...ast.content, para('Added')],
      }))
      const removeAfter = server.runtime.hooks.addFilter(
        'post:afterRender',
        (html) => `${html}<!-- by plugin -->`,
      )
      try {
        const post = await create('author', { contentAst: doc('Body') })
        expect(post.contentHtml).toBe('<p>Body</p><p>Added</p><!-- by plugin -->')
        // Only the HTML changes. The stored document is the author's.
        expect(post.contentAst).toEqual(doc('Body'))
      } finally {
        removeBefore()
        removeAfter()
      }
    })

    test('a plugin can reject a save, with a message for the user, and nothing is written', async () => {
      const wanted = slug()
      const remove = server.runtime.hooks.addFilter('post:beforeSave', () => {
        throw new HookAbortError('This address is reserved')
      })
      try {
        const response = await send('POST', '/api/posts', 'author', {
          type: 'post',
          slug: wanted,
          title: 'x',
          contentAst: doc('x'),
        })
        expect(response.status).toBe(422)
        const body = (await response.json()) as { error: { message: string } }
        expect(body.error.message).toBe('This address is reserved')
      } finally {
        remove()
      }
      const { db, schema } = commonQueries(server.handle)
      expect(await db.select().from(schema.posts).where(eq(schema.posts.slug, wanted))).toEqual([])
    })

    test('a buggy filter is skipped, and the save still succeeds', async () => {
      const original = console.error
      console.error = () => {}
      const remove = server.runtime.hooks.addFilter('post:beforeSave', () => {
        throw new Error('plugin bug')
      })
      try {
        expect((await create('author', { title: 'Survives' })).title).toBe('Survives')
      } finally {
        remove()
        console.error = original
      }
    })

    test('a filter can’t publish a post or corrupt it', async () => {
      const original = console.error
      console.error = () => {}
      const removes = [
        server.runtime.hooks.addFilter(
          'post:beforeSave',
          (draft) => ({ ...draft, status: 'published', publishedAt: new Date() }) as never,
        ),
        server.runtime.hooks.addFilter(
          'post:beforeSave',
          (draft) => ({ ...draft, contentAst: '<p>raw</p>' }) as never,
        ),
      ]
      try {
        const post = await create('contributor', { contentAst: doc('Safe') })
        expect(post.status).toBe('draft')
        expect(post.contentAst).toEqual(doc('Safe'))
      } finally {
        for (const remove of removes) remove()
        console.error = original
      }
    })

    test('filters are told about the save they are part of', async () => {
      const seen: Json[] = []
      const remove = server.runtime.hooks.addFilter('post:beforeSave', (draft, context) => {
        seen.push({
          postId: context.postId,
          status: context.status,
          actor: context.actor?.id,
          previousVersion: context.previous?.version,
        })
        return draft
      })
      try {
        const post = await create('author')
        await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 1, ...published })
        expect(seen).toEqual([
          { postId: null, status: 'draft', actor: users.author.id, previousVersion: undefined },
          { postId: post.id, status: 'published', actor: users.author.id, previousVersion: 1 },
        ])
      } finally {
        remove()
      }
    })

    test('events fire once, for the right transitions, with the saved post', async () => {
      const events: [string, number][] = []
      const { hooks } = server.runtime
      const record = (event: string) => async (payload: { post: { version: number } }) => {
        events.push([event, payload.post.version])
      }
      const removes = [
        hooks.addAction('post:onSave', record('save') as never),
        hooks.addAction('post:onPublish', record('publish') as never),
        hooks.addAction('post:onUnpublish', record('unpublish') as never),
      ]
      try {
        const post = await create('author')
        await eventually(() => events.length === 1)

        await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 1, ...published })
        await eventually(() => events.length === 3)

        await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 2, title: 'Edit' })
        await eventually(() => events.length === 4)

        await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 3, status: 'draft' })
        await eventually(() => events.length === 6)
        await Bun.sleep(20)

        expect(events.sort()).toEqual(
          [
            ['save', 1],
            ['save', 2],
            ['publish', 2],
            ['save', 3],
            ['save', 4],
            ['unpublish', 4],
          ].sort() as [string, number][],
        )
      } finally {
        for (const remove of removes) remove()
      }
    })

    test('a refused save fires no events', async () => {
      const post = await create('author')
      let fired = false
      const remove = server.runtime.hooks.addAction('post:onSave', () => {
        fired = true
      })
      try {
        await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 99, title: 'x' })
        await Bun.sleep(20)
        expect(fired).toBe(false)
      } finally {
        remove()
      }
    })
  })

  describe('reading', () => {
    test('anonymous visitors can read published posts by id or address', async () => {
      const post = await create('author', published)
      const byId = await send('GET', `/api/posts/${post.id}`, 'anon')
      expect(byId.status).toBe(200)
      const bySlug = await send('GET', `/api/posts/by-slug/${post.slug}`, 'anon')
      expect(((await bySlug.json()) as Post).id).toBe(post.id)
    })

    test('non-Latin addresses work when URL-encoded', async () => {
      const address = `مرحبا-${slug()}`
      const post = await create('author', { slug: address, ...published })
      const response = await send(
        'GET',
        `/api/posts/by-slug/${encodeURIComponent(address)}`,
        'anon',
      )
      expect(((await response.json()) as Post).id).toBe(post.id)
    })

    test('a draft can’t be found by address, except by those allowed to see it', async () => {
      const post = await create('author')
      expect((await send('GET', `/api/posts/by-slug/${post.slug}`, 'anon')).status).toBe(404)
      expect((await send('GET', `/api/posts/by-slug/${post.slug}`, 'author2')).status).toBe(404)
      expect((await send('GET', `/api/posts/by-slug/${post.slug}`, 'author')).status).toBe(200)
      expect((await send('GET', `/api/posts/by-slug/${post.slug}`, 'editor')).status).toBe(200)
    })

    test('nested pages are found under their parent', async () => {
      const shared = slug()
      const parent = await create('author', { type: 'page', ...published })
      const child = await create('author', {
        type: 'page',
        slug: shared,
        parentId: parent.id,
        ...published,
      })
      const top = await send('GET', `/api/posts/by-slug/${shared}?type=page`, 'anon')
      expect(top.status).toBe(404)
      const nested = await send(
        'GET',
        `/api/posts/by-slug/${shared}?type=page&parent=${parent.id}`,
        'anon',
      )
      expect(((await nested.json()) as Post).id).toBe(child.id)
    })

    test('a malformed id is a client error, not a crash', async () => {
      expect((await send('GET', '/api/posts/not-an-id', 'anon')).status).toBe(400)
      expect((await send('GET', `/api/posts/${newId()}`, 'anon')).status).toBe(404)
    })
  })

  describe('listing', () => {
    const type = 'listed'
    const list = async (role: Role | 'anon' | 'author2', query: string) => {
      const response = await send('GET', `/api/posts?type=${type}&${query}`, role)
      return response
    }
    const items = async (response: Response) =>
      ((await response.json()) as { items: (Post & Json)[] }).items

    let draft: Post
    let live: Post

    beforeAll(async () => {
      server.runtime.content.registerPostType({
        slug: type,
        labels: { singular: 'L', plural: 'Ls' },
      })
      draft = await create('author', { type })
      live = await create('author2', { type, ...published })
    })

    test('anonymous visitors see only what is published', async () => {
      const seen = await items(await list('anon', 'order=updated'))
      expect(seen.map((post) => post.id)).toEqual([live.id])
    })

    test('lists leave out the document and the HTML', async () => {
      const [post] = await items(await list('anon', ''))
      expect(post).toBeDefined()
      expect(post).not.toHaveProperty('contentAst')
      expect(post).not.toHaveProperty('contentHtml')
    })

    test('an author sees published posts and their own drafts', async () => {
      const seen = await items(await list('author', 'order=updated'))
      expect(seen.map((post) => post.id).sort()).toEqual([draft.id, live.id].sort())
    })

    test('a colleague doesn’t see that draft, and an editor does', async () => {
      const colleague = await items(await list('author2', 'order=updated'))
      expect(colleague.map((post) => post.id)).toEqual([live.id])
      const editor = await items(await list('editor', 'order=updated'))
      expect(editor.map((post) => post.id).sort()).toEqual([draft.id, live.id].sort())
    })

    test('asking for drafts by status follows the same rules', async () => {
      expect((await list('anon', 'status=draft')).status).toBe(401)
      const own = await items(await list('author', 'status=draft&order=updated'))
      expect(own.map((post) => post.id)).toEqual([draft.id])
      expect(await items(await list('author2', 'status=draft&order=updated'))).toEqual([])
      expect((await list('author2', `status=draft&author=${users.author.id}`)).status).toBe(403)
      expect(await items(await list('subscriber', 'status=draft&order=updated'))).toEqual([])
    })

    test('the default order lists only posts with a publication time', async () => {
      const seen = await items(await list('editor', ''))
      expect(seen.map((post) => post.id)).toEqual([live.id])
    })

    test('filtering by author works', async () => {
      const seen = await items(await list('editor', `author=${users.author.id}&order=updated`))
      expect(seen.map((post) => post.id)).toEqual([draft.id])
    })

    test.each(['limit=0', 'limit=101', 'limit=abc', 'cursor=@@@', 'order=sideways', 'status=nope'])(
      'refuses %s',
      async (query) => {
        expect((await list('anon', query)).status).toBe(400)
      },
    )

    test('a cursor with the wrong shape is refused', async () => {
      const forged = btoa(JSON.stringify({ at: 'x', id: 1 }))
      expect((await list('anon', `cursor=${forged}`)).status).toBe(400)
    })
  })

  describe('paging', () => {
    test('walks every post exactly once, even when timestamps are identical', async () => {
      const type = 'paged'
      server.runtime.content.registerPostType({
        slug: type,
        labels: { singular: 'P', plural: 'Ps' },
      })
      const expected: string[] = []
      for (let i = 0; i < 12; i += 1) {
        // Groups of four share a timestamp, so only the id can break the tie.
        const publishedAt = new Date(Date.UTC(2021, 0, 1 + Math.floor(i / 4), 0, 0, 0, 500))
        const post = await create('author', {
          type,
          status: 'published',
          publishedAt: publishedAt.toISOString(),
        })
        expected.push(post.id)
      }

      const walked: string[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const query: string = cursor ? `&cursor=${cursor}` : ''
        const response = await send('GET', `/api/posts?type=${type}&limit=5${query}`, 'anon')
        const body = (await response.json()) as {
          items: { id: string; publishedAt: string }[]
          nextCursor: string | null
        }
        walked.push(...body.items.map((post) => post.id))
        cursor = body.nextCursor
        pages += 1
        if (pages > 10) throw new Error('Paging did not terminate')
      } while (cursor)

      expect(pages).toBe(3)
      expect([...walked].sort()).toEqual([...expected].sort())
      expect(new Set(walked).size).toBe(12)
    })

    test('a page that lands exactly on the end has no next cursor', async () => {
      const type = 'exact'
      server.runtime.content.registerPostType({
        slug: type,
        labels: { singular: 'E', plural: 'Es' },
      })
      await create('author', { type, ...published })
      await create('author', { type, ...published })
      const response = await send('GET', `/api/posts?type=${type}&limit=2`, 'anon')
      const body = (await response.json()) as { items: unknown[]; nextCursor: string | null }
      expect(body.items.length).toBe(2)
      expect(body.nextCursor).toBeNull()
    })

    test('paging by last update works too', async () => {
      const type = 'updated'
      server.runtime.content.registerPostType({
        slug: type,
        labels: { singular: 'U', plural: 'Us' },
      })
      const ids: string[] = []
      for (let i = 0; i < 3; i += 1) ids.push((await create('author', { type })).id)
      const first = (await (
        await send('GET', `/api/posts?type=${type}&order=updated&limit=2`, 'editor')
      ).json()) as { items: { id: string }[]; nextCursor: string }
      const second = (await (
        await send(
          'GET',
          `/api/posts?type=${type}&order=updated&limit=2&cursor=${first.nextCursor}`,
          'editor',
        )
      ).json()) as { items: { id: string }[]; nextCursor: string | null }
      const all = [...first.items, ...second.items].map((post) => post.id)
      expect(all.sort()).toEqual(ids.sort())
      expect(second.nextCursor).toBeNull()
    })
  })

  describe('revisions', () => {
    // Long enough that an edit's patch is smaller than the document, so these really are stored as
    // patches. With tiny documents everything becomes a snapshot and rebuilding proves nothing.
    const padding = Array.from({ length: 30 }, (_, i) => `Unchanged paragraph number ${i}`)

    const editRepeatedly = async (times: number) => {
      const first = doc(...padding, 'v1')
      const post = await create('author', { contentAst: first })
      const documents = new Map<number, AstDoc>([[1, first]])
      for (let version = 1; version <= times; version += 1) {
        // The length varies, so patches have to add and remove nodes as well as change them.
        const contentAst = doc(
          ...padding,
          ...Array.from({ length: (version % 3) + 1 }, (_, i) => `v${version + 1}-${i}`),
        )
        const response = await send('PATCH', `/api/posts/${post.id}`, 'author', {
          version,
          title: `Title ${version + 1}`,
          contentAst,
        })
        if (response.status !== 200) throw new Error(await response.text())
        documents.set(version + 1, contentAst)
      }
      return { post, documents }
    }

    test('snapshots appear at each interval, with patches between', async () => {
      const { post } = await editRepeatedly(22)
      const { db, schema } = commonQueries(server.handle)
      const rows = await db
        .select({ version: schema.revisions.version, kind: schema.revisions.kind })
        .from(schema.revisions)
        .where(and(eq(schema.revisions.postId, post.id), eq(schema.revisions.kind, 'snapshot')))
        .orderBy(asc(schema.revisions.version))
      expect(rows.map((row) => row.version)).toEqual([1, 21])
    })

    test('every past version can be rebuilt exactly', async () => {
      const { post, documents } = await editRepeatedly(23)
      for (const [version, expected] of documents) {
        const response = await send('GET', `/api/posts/${post.id}/revisions/${version}`, 'author')
        expect(response.status).toBe(200)
        const revision = (await response.json()) as { contentAst: AstDoc; title: string }
        expect(revision.contentAst).toEqual(expected)
      }
    }, 30_000)

    test('a small edit to a long document is stored as a patch, not a copy', async () => {
      const paragraphs = Array.from({ length: 200 }, (_, i) => `Paragraph number ${i}`)
      const post = await create('author', { contentAst: doc(...paragraphs) })
      paragraphs[100] = 'Changed'
      await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        contentAst: doc(...paragraphs),
      })
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db
        .select()
        .from(schema.revisions)
        .where(and(eq(schema.revisions.postId, post.id), eq(schema.revisions.version, 2)))
      expect(row?.kind).toBe('diff')
      expect(row?.contentAst).toBeNull()
      expect(row?.contentPatch?.length).toBe(1)
    })

    test('a rewrite that would make a bigger patch is stored as a snapshot', async () => {
      const post = await create('author', { contentAst: doc('a') })
      await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        contentAst: { type: 'doc', content: [] },
      })
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db
        .select()
        .from(schema.revisions)
        .where(and(eq(schema.revisions.postId, post.id), eq(schema.revisions.version, 2)))
      expect(row?.kind).toBe('snapshot')
    })

    test('restoring adds a new version with the old content, and can be undone', async () => {
      const post = await create('author', { title: 'Original', contentAst: doc('Original') })
      await send('PATCH', `/api/posts/${post.id}`, 'author', {
        version: 1,
        title: 'Second',
        contentAst: doc('Second'),
      })

      const restored = await send('POST', `/api/posts/${post.id}/revisions/1/restore`, 'author', {
        version: 2,
      })
      expect(restored.status).toBe(200)
      const saved = (await restored.json()) as Post
      expect(saved.version).toBe(3)
      expect(saved.title).toBe('Original')
      expect(saved.contentAst).toEqual(doc('Original'))
      expect(saved.contentHtml).toBe('<p>Original</p>')

      const list = (await (
        await send('GET', `/api/posts/${post.id}/revisions`, 'author')
      ).json()) as { items: { version: number; message: string | null }[] }
      expect(list.items.map((item) => item.version)).toEqual([3, 2, 1])
      expect(list.items[0]?.message).toBe('Restored version 1')

      const undone = await send('POST', `/api/posts/${post.id}/revisions/2/restore`, 'author', {
        version: 3,
      })
      expect(((await undone.json()) as Post).title).toBe('Second')
    })

    test('restoring needs the current version, like any other save', async () => {
      const post = await create('author')
      await send('PATCH', `/api/posts/${post.id}`, 'author', { version: 1, title: 'Second' })
      const stale = await send('POST', `/api/posts/${post.id}/revisions/1/restore`, 'author', {
        version: 1,
      })
      expect(stale.status).toBe(409)
      expect(await errorCode(stale)).toBe('version_conflict')
    })

    test('restoring a missing version gets a 404', async () => {
      const post = await create('author')
      const response = await send('POST', `/api/posts/${post.id}/revisions/9/restore`, 'author', {
        version: 1,
      })
      expect(response.status).toBe(404)
      expect(await errorCode(response)).toBe('revision_not_found')
    })

    test('history is private: a published post’s drafts stay with those who can edit it', async () => {
      const post = await create('author', published)
      for (const role of ['anon', 'subscriber', 'author2', 'contributor'] as const) {
        const list = await send('GET', `/api/posts/${post.id}/revisions`, role)
        expect(list.status === 401 || list.status === 403).toBe(true)
        const one = await send('GET', `/api/posts/${post.id}/revisions/1`, role)
        expect(one.status === 401 || one.status === 403).toBe(true)
      }
      expect((await send('GET', `/api/posts/${post.id}/revisions`, 'editor')).status).toBe(200)
    })

    test('someone without access can’t restore, or learn which versions exist', async () => {
      const post = await create('author', published)
      for (const version of [1, 99]) {
        const response = await send(
          'POST',
          `/api/posts/${post.id}/revisions/${version}/restore`,
          'author2',
          { version: 1 },
        )
        expect(response.status).toBe(403)
      }
    })

    test('the list pages backwards through history', async () => {
      const { post } = await editRepeatedly(4)
      const first = (await (
        await send('GET', `/api/posts/${post.id}/revisions?limit=2`, 'author')
      ).json()) as { items: { version: number }[]; nextBefore: number }
      expect(first.items.map((item) => item.version)).toEqual([5, 4])
      const second = (await (
        await send(
          'GET',
          `/api/posts/${post.id}/revisions?limit=3&before=${first.nextBefore}`,
          'author',
        )
      ).json()) as { items: { version: number }[]; nextBefore: number | null }
      expect(second.items.map((item) => item.version)).toEqual([3, 2, 1])
      expect(second.nextBefore).toBeNull()
    })

    test('pruned history gives a clear error rather than wrong content', async () => {
      const { post } = await editRepeatedly(3)
      const { db, schema } = commonQueries(server.handle)
      await db
        .delete(schema.revisions)
        .where(and(eq(schema.revisions.postId, post.id), eq(schema.revisions.version, 2)))
      const response = await send('GET', `/api/posts/${post.id}/revisions/3`, 'author')
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('revision_unavailable')
    })

    test('the database still blocks rewriting history behind the API', async () => {
      const post = await create('author')
      const { db, schema } = commonQueries(server.handle)
      let failed = false
      try {
        await db
          .update(schema.revisions)
          .set({ title: 'tampered' })
          .where(eq(schema.revisions.postId, post.id))
      } catch {
        failed = true
      }
      expect(failed).toBe(true)
    })
  })

  describe('deleting', () => {
    test('removes the post and its history, and tells plugins', async () => {
      const post = await create('author')
      let deleted = ''
      const remove = server.runtime.hooks.addAction('post:onDelete', ({ post: gone }) => {
        deleted = gone.id
      })
      try {
        const response = await send('DELETE', `/api/posts/${post.id}`, 'author')
        expect(response.status).toBe(204)
        await eventually(() => deleted === post.id)
      } finally {
        remove()
      }
      expect((await send('GET', `/api/posts/${post.id}`, 'author')).status).toBe(404)
      const { db, schema } = commonQueries(server.handle)
      expect(
        await db.select().from(schema.revisions).where(eq(schema.revisions.postId, post.id)),
      ).toEqual([])
    })

    test('deleting twice is a 404, and anonymous users are refused', async () => {
      const post = await create('author', published)
      expect((await send('DELETE', `/api/posts/${post.id}`, 'anon')).status).toBe(401)
      expect((await send('DELETE', `/api/posts/${post.id}`, 'author')).status).toBe(204)
      expect((await send('DELETE', `/api/posts/${post.id}`, 'author')).status).toBe(404)
    })

    test('children outlive a deleted parent', async () => {
      const parent = await create('author', { type: 'page' })
      const child = await create('author', { type: 'page', parentId: parent.id })
      await send('DELETE', `/api/posts/${parent.id}`, 'author')
      const stored = (await (await send('GET', `/api/posts/${child.id}`, 'author')).json()) as Post
      expect(stored.parentId).toBeNull()
    })
  })
})

describe('the typed client', () => {
  test('covers posts, with request and response types', async () => {
    const server = await startTestServer('libsql')
    try {
      await server.setUp()
      const { cookie } = await server.userWithRole('author')
      const client = hc<AppType>('http://localhost:3000', {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(String(input))
          return server.request(url.pathname + url.search, init)
        },
        headers: { cookie },
      })

      const created = await client.api.posts.$post({
        json: { type: 'post', slug: 'typed', title: 'Typed', contentAst: doc('x'), meta: {} },
      })
      expect(created.status).toBe(201)
      if (created.status !== 201) return
      const post = await created.json()
      // These fail to compile if the types are lost.
      const version: number = post.version
      const html: string | null = post.contentHtml
      expect(version).toBe(1)
      expect(html).toBe('<p>x</p>')

      const listed = await client.api.posts.$get({ query: { type: 'post', limit: '5' } as never })
      expect(listed.status).toBe(200)

      const updated = await client.api.posts[':id'].$patch({
        param: { id: post.id },
        json: { version: 1, title: 'Renamed' },
      })
      expect(updated.status).toBe(200)
    } finally {
      await server.stop()
    }
  })
})
