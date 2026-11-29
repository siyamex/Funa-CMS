import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { HookAbortError } from '@funa-cms/core-sdk'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { desc, eq } from 'drizzle-orm'
import { publishDuePosts, runScheduledTasks } from '../src/services/scheduler'
import { startTestServer, type TestServer } from './helpers'

const FUTURE_MS = 60 * 60 * 1000
const doc = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
}

async function eventually(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Condition was not met in time')
    await Bun.sleep(5)
  }
}

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let cookie = ''
  let authorId = ''

  const send = (method: string, path: string, body?: unknown, withCookie = true) =>
    server.request(path, {
      method,
      headers: {
        ...(withCookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const schedule = async (publishAt = new Date(Date.now() + FUTURE_MS)) => {
    const response = await send('POST', '/api/posts', {
      type: 'post',
      slug: newId().toLowerCase(),
      title: 'Scheduled',
      contentAst: doc,
      status: 'scheduled',
      publishedAt: new Date(Date.now() + FUTURE_MS).toISOString(),
    })
    if (response.status !== 201) throw new Error(await response.text())
    const post = (await response.json()) as { id: string }
    // The API refuses past times, so overdue posts are set up directly.
    if (publishAt.getTime() <= Date.now()) {
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.posts)
        .set({ publishedAt: publishAt })
        .where(eq(schema.posts.id, post.id))
    }
    return post.id
  }

  const statusOf = async (id: string) => {
    const { db, schema } = commonQueries(server.handle)
    const [row] = await db.select().from(schema.posts).where(eq(schema.posts.id, id))
    return row
  }

  const overdue = () => new Date(Date.now() - 60_000)

  /** Tests share a database, so each clears what the last one left behind. */
  const clearDue = () => publishDuePosts(server.runtime)

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    const author = await server.userWithRole('author')
    cookie = author.cookie
    authorId = author.id
  }, 60_000)

  afterAll(() => server.stop())

  test('a post whose time has come is published, keeping its scheduled time', async () => {
    const at = overdue()
    const id = await schedule(at)
    expect((await send('GET', `/api/posts/${id}`, undefined, false)).status).toBe(404)

    const result = await publishDuePosts(server.runtime)

    expect(result.published).toBe(1)
    const post = await statusOf(id)
    expect(post?.status).toBe('published')
    expect(post?.publishedAt?.getTime()).toBe(at.getTime())
    expect(post?.authorId).toBe(authorId)
    expect((await send('GET', `/api/posts/${id}`, undefined, false)).status).toBe(200)
  })

  test('a post scheduled for later is left alone, and goes out when its time comes', async () => {
    await clearDue()
    const id = await schedule()
    // All zeros: a post that isn't due must not even be attempted.
    expect(await publishDuePosts(server.runtime)).toEqual({ published: 0, skipped: 0, failed: 0 })
    expect((await statusOf(id))?.status).toBe('scheduled')

    const { db, schema } = commonQueries(server.handle)
    await db.update(schema.posts).set({ publishedAt: overdue() }).where(eq(schema.posts.id, id))
    await publishDuePosts(server.runtime)
    expect((await statusOf(id))?.status).toBe('published')
  })

  test('the change is recorded in history, attributed to no one', async () => {
    const id = await schedule(overdue())
    await publishDuePosts(server.runtime)
    const { db, schema } = commonQueries(server.handle)
    const [latest] = await db
      .select()
      .from(schema.revisions)
      .where(eq(schema.revisions.postId, id))
      .orderBy(desc(schema.revisions.version))
      .limit(1)
    expect(latest?.version).toBe(2)
    expect(latest?.message).toBe('Published on schedule')
    expect(latest?.authorId).toBeNull()
  })

  test('with runs racing, each post publishes once and fires its event once', async () => {
    const ids = await Promise.all([schedule(overdue()), schedule(overdue()), schedule(overdue())])
    const fired: string[] = []
    const remove = server.runtime.hooks.addAction('post:onPublish', ({ post }) => {
      fired.push(post.id)
    })
    try {
      const results = await Promise.all(
        Array.from({ length: 4 }, () => publishDuePosts(server.runtime)),
      )
      expect(results.reduce((sum, result) => sum + result.published, 0)).toBe(3)
      expect(results.reduce((sum, result) => sum + result.failed, 0)).toBe(0)

      await eventually(() => fired.length >= 3)
      await Bun.sleep(30)
      expect([...fired].sort()).toEqual([...ids].sort())

      const { db, schema } = commonQueries(server.handle)
      for (const id of ids) {
        const rows = await db.select().from(schema.revisions).where(eq(schema.revisions.postId, id))
        expect(rows.map((row) => row.version).sort()).toEqual([1, 2])
      }
    } finally {
      remove()
    }
  })

  test('an editor’s save during the run wins, and the post goes out on the next one', async () => {
    const id = await schedule(overdue())
    // A plugin filter runs mid-save, which is the moment a person's save could land.
    let raced = false
    const remove = server.runtime.hooks.addFilter('post:beforeSave', async (draft, context) => {
      if (!raced && context.postId === id && context.actor === null) {
        raced = true
        await send('PATCH', `/api/posts/${id}`, { version: 1, title: 'Edited by a person' })
      }
      return draft
    })
    try {
      const first = await publishDuePosts(server.runtime)
      expect(first.skipped).toBe(1)
      expect(first.published).toBe(0)
      expect((await statusOf(id))?.title).toBe('Edited by a person')
      expect((await statusOf(id))?.status).toBe('scheduled')
    } finally {
      remove()
    }

    expect((await publishDuePosts(server.runtime)).published).toBe(1)
    const post = await statusOf(id)
    expect(post?.status).toBe('published')
    expect(post?.title).toBe('Edited by a person')
  })

  test('a post moved back to draft after the run listed it is not published', async () => {
    await clearDue()
    const first = await schedule(new Date(Date.now() - 120_000))
    const second = await schedule(overdue())
    // Saving the first post is the moment between listing the second and saving it.
    const remove = server.runtime.hooks.addFilter('post:beforeSave', async (draft, context) => {
      if (context.postId === first && context.actor === null) {
        const moved = await send('PATCH', `/api/posts/${second}`, { version: 1, status: 'draft' })
        expect(moved.status).toBe(200)
      }
      return draft
    })
    try {
      const result = await publishDuePosts(server.runtime)
      expect(result).toEqual({ published: 1, skipped: 1, failed: 0 })
      expect((await statusOf(second))?.status).toBe('draft')
    } finally {
      remove()
    }
  })

  test('moving a post back to draft stops it going out', async () => {
    const id = await schedule()
    await send('PATCH', `/api/posts/${id}`, { version: 1, status: 'draft' })
    const { db, schema } = commonQueries(server.handle)
    await db.update(schema.posts).set({ publishedAt: overdue() }).where(eq(schema.posts.id, id))
    await publishDuePosts(server.runtime)
    expect((await statusOf(id))?.status).toBe('draft')
  })

  test('one post a plugin refuses doesn’t hold up the others, and stays scheduled', async () => {
    const original = console.error
    const logged: unknown[] = []
    console.error = (...args: unknown[]) => void logged.push(args)
    await clearDue()
    const bad = await schedule(new Date(Date.now() - 120_000))
    const good = await schedule(overdue())
    const remove = server.runtime.hooks.addFilter('post:beforeSave', (draft, context) => {
      if (context.postId === bad) throw new HookAbortError('Not this one')
      return draft
    })
    try {
      const result = await publishDuePosts(server.runtime)
      expect(result.failed).toBe(1)
      expect(result.published).toBe(1)
      expect((await statusOf(bad))?.status).toBe('scheduled')
      expect((await statusOf(good))?.status).toBe('published')
      expect(logged.length).toBe(1)
    } finally {
      remove()
      console.error = original
    }
    expect((await publishDuePosts(server.runtime)).published).toBe(1)
  })

  test('more posts than fit in one batch all go out, oldest first', async () => {
    await clearDue()
    const count = 53
    const start = Date.now() - 600_000
    const ids: string[] = []
    const { db, schema } = commonQueries(server.handle)
    for (let i = 0; i < count; i += 1) {
      const id = newId()
      ids.push(id)
      await db.insert(schema.posts).values({
        id,
        authorId,
        slug: id.toLowerCase(),
        status: 'scheduled',
        publishedAt: new Date(start + i * 1000),
      })
    }
    const order: string[] = []
    const remove = server.runtime.hooks.addFilter('post:beforeSave', (draft, context) => {
      if (context.postId) order.push(context.postId)
      return draft
    })
    try {
      const result = await publishDuePosts(server.runtime)
      expect(result.published).toBe(count)
      expect(order).toEqual(ids)
    } finally {
      remove()
    }
  }, 60_000)

  test('nothing due means nothing happens', async () => {
    await clearDue()
    expect(await publishDuePosts(server.runtime)).toEqual({ published: 0, skipped: 0, failed: 0 })
  })

  test('old rate limit counters are cleared, and current ones kept', async () => {
    const { db, schema } = commonQueries(server.handle)
    const oldKey = `old-${newId()}`
    const newKey = `new-${newId()}`
    await db.insert(schema.rateLimits).values([
      { key: oldKey, count: 1, lastRequest: Date.now() - 2 * 24 * 60 * 60 * 1000 },
      { key: newKey, count: 1, lastRequest: Date.now() },
    ])
    await runScheduledTasks(server.runtime)
    const keys = (await db.select({ key: schema.rateLimits.key }).from(schema.rateLimits)).map(
      (row) => row.key,
    )
    expect(keys).not.toContain(oldKey)
    expect(keys).toContain(newKey)
  })
})
