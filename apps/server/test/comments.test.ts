import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { HookAbortError } from '@funa-cms/core-sdk'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { newId, type Role } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { freshIp, startTestServer, type TestServer } from './helpers'

const LONG_AGO = '2020-01-02T03:04:05.678Z'
const doc = { type: 'doc', content: [] }

type Json = Record<string, unknown>

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

async function eventually(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Condition was not met in time')
    await Bun.sleep(5)
  }
}

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  const users = {} as Record<Role, { id: string; cookie: string }>
  let openPost = ''
  let unique = 0

  const send = (method: string, path: string, role: Role | 'anon', body?: unknown, ip?: string) =>
    server.request(
      path,
      {
        method,
        headers: {
          ...(role === 'anon' ? {} : { cookie: users[role].cookie }),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      ip,
    )

  const makePost = async (overrides: Json = {}): Promise<string> => {
    const response = await send('POST', '/api/posts', 'author', {
      type: 'post',
      slug: newId().toLowerCase(),
      title: 'Post',
      contentAst: doc,
      status: 'published',
      publishedAt: LONG_AGO,
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return ((await response.json()) as { id: string }).id
  }

  /** Comment text is unique per call, because identical text counts as a duplicate. */
  const guest = (overrides: Json = {}): Json => {
    unique += 1
    return {
      postId: openPost,
      content: `A comment ${unique}`,
      authorName: 'Grace',
      authorEmail: 'grace@example.com',
      ...overrides,
    }
  }

  const comment = async (body: Json = guest(), role: Role | 'anon' = 'anon') => {
    const response = await send('POST', '/api/comments', role, body)
    if (response.status !== 201) {
      throw new Error(`Comment failed: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as Json & { id: string; status: string; content: string }
  }

  const approve = (id: string) =>
    send('PATCH', `/api/comments/${id}`, 'editor', { status: 'approved' })

  const setPolicy = async (policy: Json) => {
    const { db, schema } = commonQueries(server.handle)
    await db
      .update(schema.settings)
      .set({ value: policy })
      .where(eq(schema.settings.key, 'comments.policy'))
  }
  const DEFAULT_POLICY = { requireSignIn: false, holdForModeration: true }

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    for (const role of ['super_admin', 'editor', 'author', 'contributor', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
    openPost = await makePost()
  }, 60_000)

  afterAll(() => server.stop())

  describe('posting', () => {
    test('a guest’s comment is saved and waits for approval', async () => {
      const created = await comment()
      expect(created.status).toBe('pending')

      const { db, schema } = commonQueries(server.handle)
      const [row] = await db
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.id, created.id))
      expect(row?.status).toBe('pending')
      expect(row?.authorEmail).toBe('grace@example.com')
    })

    test('the response doesn’t echo private details back', async () => {
      const created = await comment()
      expect(JSON.stringify(created)).not.toContain('grace@example.com')
      expect(created).not.toHaveProperty('ipAddress')
      expect(created).not.toHaveProperty('authorEmail')
    })

    test('the IP address comes from the platform, not from the client', async () => {
      const ip = freshIp()
      const response = await server.request(
        '/api/comments',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-of-client-ip': '6.6.6.6',
            'x-forwarded-for': '6.6.6.6',
            'user-agent': 'Test Browser',
          },
          body: JSON.stringify(guest()),
        },
        ip,
      )
      const { id } = (await response.json()) as { id: string }
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db.select().from(schema.comments).where(eq(schema.comments.id, id))
      expect(row?.ipAddress).toBe(ip)
      expect(row?.userAgent).toBe('Test Browser')
    })

    test.each<[string, Json]>([
      ['no name', { authorName: undefined }],
      ['no email', { authorEmail: undefined }],
    ])('a guest with %s is refused', async (_label, change) => {
      const response = await send('POST', '/api/comments', 'anon', guest(change))
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('author_required')
    })

    test.each<[string, Json]>([
      ['an empty comment', { content: '   ' }],
      ['an oversized comment', { content: 'x'.repeat(10_001) }],
      ['a null character', { content: 'bad\u0000text' }],
      ['a bad email', { authorEmail: 'not-an-email' }],
      ['a javascript: address', { authorUrl: 'javascript:alert(1)' }],
      ['a forged status', { status: 'approved' }],
      ['a forged author', { authorId: newId() }],
      ['a bad post id', { postId: 'nope' }],
    ])('%s is refused', async (_label, change) => {
      const response = await send('POST', '/api/comments', 'anon', guest(change))
      expect(response.status).toBe(400)
    })

    test('markup is stored as plain text, for themes to escape', async () => {
      const content = '<script>alert(1)</script>'
      expect((await comment(guest({ content }))).content).toBe(content)
    })

    test('signed-in comments use the account’s name, whatever the request says', async () => {
      const { id } = await comment(
        guest({ authorName: 'The Real Admin', authorEmail: 'admin@example.com' }),
        'subscriber',
      )
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db.select().from(schema.comments).where(eq(schema.comments.id, id))
      expect(row?.authorName).toBe('subscriber')
      expect(row?.authorEmail).toBe('subscriber-5@example.com')
      expect(row?.authorId).toBe(users.subscriber.id)
    })

    test('a moderator’s comment goes straight up, and others’ don’t', async () => {
      expect((await comment(guest(), 'editor')).status).toBe('approved')
      expect((await comment(guest(), 'subscriber')).status).toBe('pending')
    })

    test('posting the same comment twice is refused', async () => {
      const body = guest()
      await comment(body)
      const response = await send('POST', '/api/comments', 'anon', body)
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('duplicate_comment')
    })
  })

  describe('where comments are allowed', () => {
    test.each<[string, Json]>([
      ['a draft', { status: 'draft', publishedAt: null }],
      ['a pending post', { status: 'pending', publishedAt: null }],
      ['an archived post', { status: 'archived' }],
    ])('%s looks like it doesn’t exist', async (_label, change) => {
      const postId = await makePost(change)
      const response = await send('POST', '/api/comments', 'anon', guest({ postId }))
      expect(response.status).toBe(404)
      expect(await errorCode(response)).toBe('post_not_found')
    })

    test('a post that doesn’t exist gets the same answer', async () => {
      const response = await send('POST', '/api/comments', 'anon', guest({ postId: newId() }))
      expect(response.status).toBe(404)
    })

    test('a post can close its comments', async () => {
      const postId = await makePost({ commentsEnabled: false })
      const response = await send('POST', '/api/comments', 'anon', guest({ postId }))
      expect(response.status).toBe(403)
      expect(await errorCode(response)).toBe('comments_closed')
    })

    test('comments can be closed later, and reopened', async () => {
      const postId = await makePost()
      await comment(guest({ postId }))
      await send('PATCH', `/api/posts/${postId}`, 'author', { version: 1, commentsEnabled: false })
      expect((await send('POST', '/api/comments', 'anon', guest({ postId }))).status).toBe(403)
      await send('PATCH', `/api/posts/${postId}`, 'author', { version: 2, commentsEnabled: true })
      expect((await send('POST', '/api/comments', 'anon', guest({ postId }))).status).toBe(201)
    })

    test('post types that don’t support comments refuse them', async () => {
      const postId = await makePost({ type: 'page' })
      const response = await send('POST', '/api/comments', 'anon', guest({ postId }))
      expect(await errorCode(response)).toBe('comments_closed')
    })

    test('the sign-in policy shuts out guests, but not members', async () => {
      await setPolicy({ requireSignIn: true, holdForModeration: true })
      try {
        const refused = await send('POST', '/api/comments', 'anon', guest())
        expect(refused.status).toBe(401)
        expect((await send('POST', '/api/comments', 'subscriber', guest())).status).toBe(201)
      } finally {
        await setPolicy(DEFAULT_POLICY)
      }
    })

    test('with moderation off, comments go straight up, unless they look like spam', async () => {
      await setPolicy({ requireSignIn: false, holdForModeration: false })
      try {
        expect((await comment()).status).toBe('approved')
        const links = 'see http://a.io and http://b.io and www.c.io'
        expect((await comment(guest({ content: links }))).status).toBe('pending')
      } finally {
        await setPolicy(DEFAULT_POLICY)
      }
    })

    test('a damaged policy falls back to the cautious default', async () => {
      await setPolicy({ nonsense: true })
      try {
        expect((await comment()).status).toBe('pending')
      } finally {
        await setPolicy(DEFAULT_POLICY)
      }
    })
  })

  describe('spam protection', () => {
    test('filling the bot trap looks like success, but saves nothing', async () => {
      const content = `trap ${newId()}`
      const response = await send(
        'POST',
        '/api/comments',
        'anon',
        guest({ content, website: 'http://spam.example' }),
      )
      expect(response.status).toBe(201)
      expect(((await response.json()) as { status: string }).status).toBe('pending')

      const { db, schema } = commonQueries(server.handle)
      expect(
        await db.select().from(schema.comments).where(eq(schema.comments.content, content)),
      ).toEqual([])
    })

    test('a flood from one address is cut off, and others are unaffected', async () => {
      const ip = freshIp()
      const statuses: number[] = []
      for (let i = 0; i < 7; i += 1) {
        statuses.push((await send('POST', '/api/comments', 'anon', guest(), ip)).status)
      }
      expect(statuses.slice(0, 5).every((status) => status === 201)).toBe(true)
      expect(statuses.at(-1)).toBe(429)

      expect((await send('POST', '/api/comments', 'anon', guest())).status).toBe(201)
    })

    test('the limit holds when requests arrive all at once', async () => {
      const ip = freshIp()
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => send('POST', '/api/comments', 'anon', guest(), ip)),
      )
      const accepted = responses.filter((response) => response.status === 201).length
      expect(accepted).toBeLessThanOrEqual(5)
      expect(responses.filter((response) => response.status === 429).length).toBeGreaterThan(0)
    })

    test('forged IP headers don’t get around it', async () => {
      const ip = freshIp()
      let last = 0
      for (let i = 0; i < 7; i += 1) {
        const response = await server.request(
          '/api/comments',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-of-client-ip': `9.9.9.${i}`,
              'x-forwarded-for': `9.9.9.${i}`,
            },
            body: JSON.stringify(guest()),
          },
          ip,
        )
        last = response.status
      }
      expect(last).toBe(429)
    })

    test('the limit tells the client when to retry', async () => {
      const ip = freshIp()
      let response = new Response()
      for (let i = 0; i < 6; i += 1)
        response = await send('POST', '/api/comments', 'anon', guest(), ip)
      const body = (await response.json()) as {
        error: { code: string; details: { retryAfter: number } }
      }
      expect(body.error.code).toBe('rate_limited')
      expect(body.error.details.retryAfter).toBeGreaterThan(0)
      expect(body.error.details.retryAfter).toBeLessThanOrEqual(60)
    })

    test('the allowance comes back when the window passes', async () => {
      const ip = freshIp()
      for (let i = 0; i < 6; i += 1) await send('POST', '/api/comments', 'anon', guest(), ip)
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.rateLimits)
        .set({ lastRequest: Date.now() - 120_000 })
        .where(eq(schema.rateLimits.key, `comment:${ip}`))
      expect((await send('POST', '/api/comments', 'anon', guest(), ip)).status).toBe(201)
    })

    test('moderators aren’t limited', async () => {
      const ip = freshIp()
      for (let i = 0; i < 7; i += 1) {
        expect((await send('POST', '/api/comments', 'editor', guest(), ip)).status).toBe(201)
      }
    })
  })

  describe('threads', () => {
    test('a reply points at its parent', async () => {
      const parent = await comment()
      await approve(parent.id)
      const reply = await comment(guest({ parentId: parent.id }))
      expect(reply['parentId']).toBe(parent.id)
    })

    test('you can’t reply to a hidden comment, or learn that it exists', async () => {
      const pending = await comment()
      const toPending = await send('POST', '/api/comments', 'anon', guest({ parentId: pending.id }))
      const toMissing = await send('POST', '/api/comments', 'anon', guest({ parentId: newId() }))
      expect(toPending.status).toBe(400)
      expect(await errorCode(toPending)).toBe(await errorCode(toMissing))
    })

    test('a reply must be on the same post as its parent', async () => {
      const parent = await comment()
      await approve(parent.id)
      const postId = await makePost()
      const response = await send(
        'POST',
        '/api/comments',
        'anon',
        guest({ postId, parentId: parent.id }),
      )
      expect(await errorCode(response)).toBe('parent_not_found')
    })

    test('threads can’t nest forever', async () => {
      const postId = await makePost()
      let parentId: string | null = null
      let last: Response | undefined
      for (let i = 0; i < 9; i += 1) {
        last = await send('POST', '/api/comments', 'editor', guest({ postId, parentId }))
        if (last.status !== 201) break
        parentId = ((await last.clone().json()) as { id: string }).id
      }
      expect(last?.status).toBe(400)
      expect(await errorCode(last as Response)).toBe('thread_too_deep')
    })
  })

  describe('reading', () => {
    test('only approved comments are public, oldest first', async () => {
      const postId = await makePost()
      const first = await comment(guest({ postId }))
      const hidden = await comment(guest({ postId }))
      const second = await comment(guest({ postId }))
      await approve(first.id)
      await approve(second.id)

      const response = await send('GET', `/api/posts/${postId}/comments`, 'anon')
      const body = (await response.json()) as { items: { id: string }[]; total: number }
      const ids = body.items.map((item) => item.id)
      expect(ids).toEqual([first.id, second.id])
      expect(ids).not.toContain(hidden.id)
      expect(body.total).toBe(2)
    })

    test.each(['spam', 'trash'])(
      'a comment marked %s disappears from public view',
      async (status) => {
        const postId = await makePost()
        const created = await comment(guest({ postId }))
        await approve(created.id)
        await send('PATCH', `/api/comments/${created.id}`, 'editor', { status })
        const body = (await (
          await send('GET', `/api/posts/${postId}/comments`, 'anon')
        ).json()) as {
          items: unknown[]
        }
        expect(body.items).toEqual([])
      },
    )

    test('public comments never contain an email address or IP address', async () => {
      const postId = await makePost()
      const created = await comment(
        guest({ postId, authorEmail: 'private@example.com', authorUrl: 'https://grace.example' }),
      )
      await approve(created.id)
      const response = await send(
        'GET',
        `/api/posts/${postId}/comments`,
        'anon',
        undefined,
        '203.0.113.9',
      )
      const text = await response.text()
      expect(text).not.toContain('private@example.com')
      expect(text).not.toContain('203.0.113.9')
      expect(text).toContain('https://grace.example')
      const { items } = JSON.parse(text) as { items: Json[] }
      expect(Object.keys(items[0] ?? {}).sort()).toEqual(
        ['authorName', 'authorUrl', 'content', 'createdAt', 'id', 'parentId', 'postId'].sort(),
      )
    })

    test('a draft’s comments are hidden along with it', async () => {
      const postId = await makePost()
      await send('PATCH', `/api/posts/${postId}`, 'author', { version: 1, status: 'draft' })
      expect((await send('GET', `/api/posts/${postId}/comments`, 'anon')).status).toBe(404)
    })

    test('pages walk every comment exactly once', async () => {
      const postId = await makePost()
      const expected: string[] = []
      for (let i = 0; i < 7; i += 1) {
        expected.push((await comment(guest({ postId }), 'editor')).id)
      }
      const walked: string[] = []
      let cursor: string | null = null
      do {
        const query: string = cursor ? `&cursor=${cursor}` : ''
        const page = (await (
          await send('GET', `/api/posts/${postId}/comments?limit=3${query}`, 'anon')
        ).json()) as { items: { id: string }[]; nextCursor: string | null }
        walked.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
      } while (cursor)
      expect(walked).toEqual(expected)
    })
  })

  describe('moderating', () => {
    test.each(['anon', 'subscriber', 'contributor', 'author'] as const)(
      '%s can’t see the queue or change a comment',
      async (role) => {
        const { id } = await comment()
        const denied = role === 'anon' ? 401 : 403
        expect((await send('GET', '/api/comments', role)).status).toBe(denied)
        expect(
          (await send('PATCH', `/api/comments/${id}`, role, { status: 'approved' })).status,
        ).toBe(denied)
        expect((await send('DELETE', `/api/comments/${id}`, role)).status).toBe(denied)
      },
    )

    test('the queue shows pending comments with what’s needed to spot abuse', async () => {
      const postId = await makePost()
      const ip = freshIp()
      const response = await send('POST', '/api/comments', 'anon', guest({ postId }), ip)
      const { id } = (await response.json()) as { id: string }

      const queue = (await (
        await send('GET', `/api/comments?post=${postId}`, 'editor')
      ).json()) as { items: { id: string; authorEmail: string; ipAddress: string }[] }
      expect(queue.items.map((item) => item.id)).toEqual([id])
      expect(queue.items[0]?.authorEmail).toBe('grace@example.com')
      expect(queue.items[0]?.ipAddress).toBe(ip)
    })

    test('the queue filters by status, and pages', async () => {
      const postId = await makePost()
      const ids: string[] = []
      for (let i = 0; i < 3; i += 1) ids.push((await comment(guest({ postId }))).id)
      await send('PATCH', `/api/comments/${ids[0]}`, 'editor', { status: 'spam' })

      const pending = (await (
        await send('GET', `/api/comments?post=${postId}&limit=1`, 'editor')
      ).json()) as { items: { id: string }[]; nextCursor: string }
      expect(pending.items.length).toBe(1)
      const next = (await (
        await send(
          'GET',
          `/api/comments?post=${postId}&limit=1&cursor=${pending.nextCursor}`,
          'editor',
        )
      ).json()) as { items: { id: string }[]; nextCursor: string | null }
      expect([...pending.items, ...next.items].map((item) => item.id).sort()).toEqual(
        ids.slice(1).sort(),
      )
      expect(next.nextCursor).toBeNull()

      const spam = (await (
        await send('GET', `/api/comments?post=${postId}&status=spam`, 'editor')
      ).json()) as { items: { id: string }[] }
      expect(spam.items.map((item) => item.id)).toEqual([ids[0] as string])
    })

    test('a moderator can edit a comment’s text', async () => {
      const { id } = await comment()
      const response = await send('PATCH', `/api/comments/${id}`, 'editor', {
        content: 'Cleaned up',
      })
      expect(((await response.json()) as { content: string }).content).toBe('Cleaned up')
    })

    test('an empty update, and a missing comment, are refused', async () => {
      const { id } = await comment()
      expect((await send('PATCH', `/api/comments/${id}`, 'editor', {})).status).toBe(400)
      expect(
        (await send('PATCH', `/api/comments/${newId()}`, 'editor', { status: 'spam' })).status,
      ).toBe(404)
    })

    test('deleting removes it, and its replies survive at the top level', async () => {
      const postId = await makePost()
      const parent = await comment(guest({ postId }), 'editor')
      const reply = await comment(guest({ postId, parentId: parent.id }), 'editor')

      expect((await send('DELETE', `/api/comments/${parent.id}`, 'editor')).status).toBe(204)
      expect((await send('DELETE', `/api/comments/${parent.id}`, 'editor')).status).toBe(404)

      const body = (await (await send('GET', `/api/posts/${postId}/comments`, 'anon')).json()) as {
        items: { id: string; parentId: string | null }[]
      }
      expect(body.items).toEqual([expect.objectContaining({ id: reply.id, parentId: null })])
    })

    test('deleting a post removes its comments', async () => {
      const postId = await makePost()
      const { id } = await comment(guest({ postId }))
      await send('DELETE', `/api/posts/${postId}`, 'author')
      const { db, schema } = commonQueries(server.handle)
      expect(await db.select().from(schema.comments).where(eq(schema.comments.id, id))).toEqual([])
    })
  })

  describe('plugin hooks', () => {
    test('a spam filter can mark a comment as spam', async () => {
      const remove = server.runtime.hooks.addFilter('comment:beforeSave', (draft, context) => ({
        ...draft,
        status: draft.content.includes('casino') && !context.actor ? 'spam' : draft.status,
      }))
      try {
        expect((await comment(guest({ content: `Win at casino ${newId()}` }))).status).toBe('spam')
        expect((await comment()).status).toBe('pending')
      } finally {
        remove()
      }
    })

    test('a plugin can refuse a comment, with a message for the visitor', async () => {
      const remove = server.runtime.hooks.addFilter('comment:beforeSave', () => {
        throw new HookAbortError('Comments from this address are blocked')
      })
      try {
        const response = await send('POST', '/api/comments', 'anon', guest())
        expect(response.status).toBe(422)
        const { error } = (await response.json()) as { error: { message: string } }
        expect(error.message).toBe('Comments from this address are blocked')
      } finally {
        remove()
      }
    })

    test('a filter that returns garbage is skipped, and the comment still saves', async () => {
      const original = console.error
      console.error = () => {}
      const remove = server.runtime.hooks.addFilter(
        'comment:beforeSave',
        (draft) => ({ ...draft, status: 'published' }) as never,
      )
      try {
        expect((await comment()).status).toBe('pending')
      } finally {
        remove()
        console.error = original
      }
    })

    test('events fire on creation and on status changes, but not on unrelated edits', async () => {
      const events: string[] = []
      const { hooks } = server.runtime
      const removes = [
        hooks.addAction('comment:onCreate', ({ comment: created }) => {
          events.push(`create:${created.status}`)
        }),
        hooks.addAction('comment:onStatusChange', ({ comment: changed, previousStatus }) => {
          events.push(`status:${previousStatus}>${changed.status}`)
        }),
      ]
      try {
        const { id } = await comment()
        await eventually(() => events.length === 1)
        await approve(id)
        await eventually(() => events.length === 2)
        await send('PATCH', `/api/comments/${id}`, 'editor', { content: 'Edited' })
        await approve(id)
        await Bun.sleep(20)
        expect(events).toEqual(['create:pending', 'status:pending>approved'])
      } finally {
        for (const remove of removes) remove()
      }
    })
  })
})
