import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { newId, type Role } from '@funa-cms/shared'
import { Hono } from 'hono'
import { cachedJson, cacheKey, storeKeyFor } from '../src/cache/respond'
import { type CacheStore, createMemoryStore } from '../src/cache/store'
import { invalidate } from '../src/cache/tags'
import { createLocalStorage } from '../src/media/storage-local'
import type { AppEnv } from '../src/middleware'
import { ADMIN, startTestServer, type TestServer } from './helpers'

type Json = Record<string, unknown>
const LONG_AGO = '2020-01-02T03:04:05.678Z'
const doc = { type: 'doc', content: [] }

/** A list response's items, or none when the body is missing. */
const itemsOf = <T = { id: string }>(body: Json | null): T[] => (body?.['items'] ?? []) as T[]

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let dir: string
  let store: ReturnType<typeof createMemoryStore>
  const users = {} as Record<Role, { id: string; cookie: string }>

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of cache '))
    store = createMemoryStore({ maxBytes: 8 * 1024 * 1024 })
    server = await startTestServer(
      name,
      {},
      {
        cache: { store, ttlSeconds: 3600 },
        media: { storage: createLocalStorage(dir), images: null },
      },
    )
    await server.setUp()
    for (const role of ['editor', 'author', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
    users.super_admin = { id: '', cookie: await server.signIn(ADMIN.email, ADMIN.password) }
  })

  afterAll(async () => {
    await server.stop()
    await removeDir(dir)
  })

  const send = (method: string, path: string, role: Role | 'anon', body?: Json) =>
    server.request(path, {
      method,
      headers: {
        ...(role === 'anon' ? {} : { cookie: users[role].cookie }),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  /** An anonymous read, reporting whether the cache answered and what it said. */
  const visit = async (path: string, headers: Record<string, string> = {}) => {
    const response = await server.request(path, { headers })
    const text = await response.text()
    return {
      status: response.status,
      cache: response.headers.get('x-cache'),
      etag: response.headers.get('etag'),
      cacheControl: response.headers.get('cache-control'),
      body: text ? (JSON.parse(text) as Json) : null,
    }
  }

  const publish = async (overrides: Json = {}) => {
    const response = await send('POST', '/api/posts', 'editor', {
      type: 'post',
      slug: newId().toLowerCase(),
      title: 'Original',
      contentAst: doc,
      status: 'published',
      publishedAt: LONG_AGO,
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as { id: string; slug: string; version: number }
  }

  const edit = async (id: string, changes: Json) => {
    const current = (await (await send('GET', `/api/posts/${id}`, 'editor')).json()) as {
      version: number
    }
    const response = await send('PATCH', `/api/posts/${id}`, 'editor', {
      version: current.version,
      ...changes,
    })
    if (response.status !== 200) throw new Error(await response.text())
  }

  describe('serving', () => {
    test('the second anonymous read comes from the cache, unchanged', async () => {
      const post = await publish()
      const first = await visit(`/api/posts/${post.id}`)
      const second = await visit(`/api/posts/${post.id}`)
      expect([first.cache, second.cache]).toEqual(['miss', 'hit'])
      expect(second.body).toEqual(first.body)
      expect(second.etag).toBe(first.etag)
      expect(first.cacheControl).toBe('public, no-cache')
    })

    test('a matching ETag gets a 304 with no body', async () => {
      const post = await publish()
      const { etag } = await visit(`/api/posts/${post.id}`)
      const again = await visit(`/api/posts/${post.id}`, { 'if-none-match': etag ?? '' })
      expect(again.status).toBe(304)
      expect(again.body).toBeNull()
    })

    test('signed-in readers always get a fresh, private answer', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      const response = await send('GET', `/api/posts/${post.id}`, 'editor')
      expect(response.status).toBe(200)
      expect(response.headers.get('x-cache')).toBeNull()
      expect(response.headers.get('cache-control')).toBe('private, no-cache')
    })

    test('a drafts list for an editor is never served to a visitor, or the other way round', async () => {
      const draft = await publish({ status: 'draft', publishedAt: null, title: 'Secret draft' })
      const editorView = await send('GET', '/api/posts?order=updated&limit=100', 'editor')
      const editorIds = ((await editorView.json()) as { items: { id: string }[] }).items.map(
        (p) => p.id,
      )
      expect(editorIds).toContain(draft.id)
      const visitorView = await visit('/api/posts?order=updated&limit=100')
      const visitorIds = itemsOf(visitorView.body).map((p) => p.id)
      expect(visitorIds).not.toContain(draft.id)
    })

    test('errors are not cached', async () => {
      const id = newId()
      expect((await visit(`/api/posts/${id}`)).status).toBe(404)
      expect((await visit(`/api/posts/${id}`)).cache).toBeNull()
    })

    test('a store that fails is logged and skipped, never fatal', async () => {
      const post = await publish()
      const broken: CacheStore = {
        kind: 'memory',
        get: async () => {
          throw new Error('store down')
        },
        set: async () => {
          throw new Error('store down')
        },
        delete: async () => {},
      }
      const original = console.error
      const logged: unknown[] = []
      console.error = (...args: unknown[]) => logged.push(args)
      server.runtime.cache.store = broken
      try {
        const response = await visit(`/api/posts/${post.id}`)
        expect(response.status).toBe(200)
        expect(response.body?.['id']).toBe(post.id)
      } finally {
        server.runtime.cache.store = store
        console.error = original
      }
      expect(logged.length).toBeLessThanOrEqual(1)
    })

    test('a damaged entry counts as a miss and is replaced', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      await store.set(await storeKeyFor(cacheKey('posts.id', post.id)), '{not json', 60)
      expect((await visit(`/api/posts/${post.id}`)).cache).toBe('miss')
      expect((await visit(`/api/posts/${post.id}`)).cache).toBe('hit')
    })
  })

  describe('posts', () => {
    test('editing a published post shows the change at once', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      await edit(post.id, { title: 'Edited' })
      const after = await visit(`/api/posts/${post.id}`)
      expect(after.cache).toBe('miss')
      expect(after.body?.['title']).toBe('Edited')
    })

    test('saving a draft leaves everything cached alone', async () => {
      const published = await publish()
      const draft = await publish({ status: 'draft', publishedAt: null })
      await visit(`/api/posts/${published.id}`)
      await visit('/api/posts')
      await edit(draft.id, { title: 'Still a draft' })
      expect((await visit(`/api/posts/${published.id}`)).cache).toBe('hit')
      expect((await visit('/api/posts')).cache).toBe('hit')
    })

    test('changing the address clears both the old and the new one', async () => {
      const post = await publish()
      const newSlug = `moved-${newId().toLowerCase()}`
      // Looking up the new address first, before anything lives there: a 404, which isn't cached.
      expect((await visit(`/api/posts/by-slug/${newSlug}`)).status).toBe(404)
      await visit(`/api/posts/by-slug/${post.slug}`)
      await edit(post.id, { slug: newSlug })
      expect((await visit(`/api/posts/by-slug/${post.slug}`)).status).toBe(404)
      const moved = await visit(`/api/posts/by-slug/${newSlug}`)
      expect(moved.status).toBe(200)
      expect(moved.body?.['id']).toBe(post.id)
    })

    test('unpublishing hides a post from visitors immediately', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      await visit(`/api/posts/by-slug/${post.slug}`)
      await edit(post.id, { status: 'draft' })
      expect((await visit(`/api/posts/${post.id}`)).status).toBe(404)
      expect((await visit(`/api/posts/by-slug/${post.slug}`)).status).toBe(404)
    })

    test('publishing, and deleting, change the lists', async () => {
      const before = await visit('/api/posts?limit=100')
      const post = await publish({ title: 'Fresh' })
      const after = await visit('/api/posts?limit=100')
      expect(after.cache).toBe('miss')
      const ids = itemsOf(after.body).map((item) => item.id)
      expect(ids).toContain(post.id)
      expect(before.body?.['items']).not.toEqual(after.body?.['items'])

      expect((await send('DELETE', `/api/posts/${post.id}`, 'editor')).status).toBe(204)
      const gone = await visit('/api/posts?limit=100')
      expect(itemsOf(gone.body).map((item) => item.id)).not.toContain(post.id)
      expect((await visit(`/api/posts/${post.id}`)).status).toBe(404)
    })

    test('giving a post to another author shows the new author', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      const moved = await send('PUT', `/api/posts/${post.id}/author`, 'editor', {
        authorId: users.author.id,
      })
      expect(moved.status).toBe(200)
      expect((await visit(`/api/posts/${post.id}`)).body?.['authorId']).toBe(users.author.id)
    })
  })

  describe('terms', () => {
    test('renaming a term, assigning it and deleting it all show up', async () => {
      const created = await send('POST', '/api/taxonomies/category/terms', 'editor', {
        name: `Travel ${newId().slice(-6)}`,
      })
      expect(created.status).toBe(201)
      const term = (await created.json()) as { id: string }
      const post = await publish()

      await visit(`/api/terms/${term.id}`)
      await visit(`/api/posts/${post.id}/terms`)
      await visit(`/api/posts?term=${term.id}`)

      const assigned = await send('PUT', `/api/posts/${post.id}/terms`, 'editor', {
        termIds: [term.id],
      })
      expect(assigned.status).toBe(200)
      const filtered = await visit(`/api/posts?term=${term.id}`)
      expect(itemsOf(filtered.body).map((p) => p.id)).toEqual([post.id])

      await send('PATCH', `/api/terms/${term.id}`, 'editor', { name: 'Journeys' })
      expect((await visit(`/api/terms/${term.id}`)).body?.['name']).toBe('Journeys')
      const terms = await visit(`/api/posts/${post.id}/terms`)
      expect(itemsOf<{ name: string }>(terms.body).map((t) => t.name)).toEqual(['Journeys'])

      expect((await send('DELETE', `/api/terms/${term.id}`, 'editor')).status).toBe(204)
      expect((await visit(`/api/posts/${post.id}/terms`)).body?.['items']).toEqual([])
      expect((await visit(`/api/terms/${term.id}`)).status).toBe(404)
    })
  })

  describe('comments', () => {
    test('only an approval changes what visitors see', async () => {
      const post = await publish()
      const path = `/api/posts/${post.id}/comments`
      await visit(path)
      const posted = await server.postJson('/api/comments', {
        postId: post.id,
        content: `Lovely ${newId()}`,
        authorName: 'Guest',
        authorEmail: 'guest@example.com',
      })
      expect(posted.status).toBe(201)
      const { id } = (await posted.json()) as { id: string }
      // Held for moderation, so nothing visible changed.
      expect((await visit(path)).cache).toBe('hit')

      await send('PATCH', `/api/comments/${id}`, 'editor', { status: 'approved' })
      const after = await visit(path)
      expect(after.cache).toBe('miss')
      expect(itemsOf(after.body).map((c) => c.id)).toEqual([id])
    })
  })

  describe('settings, plugins and purging', () => {
    test('changing a setting updates the public settings', async () => {
      await visit('/api/settings/public')
      const current = (await (
        await send('GET', '/api/settings/site.general', 'super_admin')
      ).json()) as {
        value: Json
      }
      const title = `Renamed ${newId().slice(-6)}`
      const saved = await send('PUT', '/api/settings/site.general', 'super_admin', {
        value: { ...current.value, title },
      })
      expect(saved.status).toBe(200)
      const after = await visit('/api/settings/public')
      expect((after.body?.['site'] as Json | undefined)?.['title']).toBe(title)
    })

    test('changing the theme clears every cached response', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      await visit('/api/taxonomies')
      await send('PUT', '/api/settings/theme.active', 'super_admin', {
        value: { slug: `theme-${newId().slice(-6).toLowerCase()}`, options: {} },
      })
      expect((await visit(`/api/posts/${post.id}`)).cache).toBe('miss')
      expect((await visit('/api/taxonomies')).cache).toBe('miss')
    })

    test('a purge clears everything, and needs settings.manage', async () => {
      const post = await publish()
      await visit(`/api/posts/${post.id}`)
      expect((await send('POST', '/api/cache/purge', 'anon')).status).toBe(401)
      expect((await send('POST', '/api/cache/purge', 'editor')).status).toBe(403)
      expect((await visit(`/api/posts/${post.id}`)).cache).toBe('hit')
      expect((await send('POST', '/api/cache/purge', 'super_admin')).status).toBe(204)
      expect((await visit(`/api/posts/${post.id}`)).cache).toBe('miss')
    })
  })

  describe('users and media', () => {
    test('a byline changes when the author is renamed, by an admin or by themselves', async () => {
      const writer = await server.userWithRole('author')
      const created = await server.request('/api/posts', {
        method: 'POST',
        headers: { cookie: writer.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'post',
          slug: newId().toLowerCase(),
          title: 'Byline',
          contentAst: doc,
          status: 'published',
          publishedAt: LONG_AGO,
        }),
      })
      expect(created.status).toBe(201)
      const path = `/api/authors/${writer.id}`
      await visit(path)

      await send('PATCH', `/api/users/${writer.id}`, 'super_admin', { name: 'Renamed by admin' })
      expect((await visit(path)).body?.['name']).toBe('Renamed by admin')

      // Better-Auth's own endpoint, which doesn't go through /api/users.
      const self = await server.request('/api/auth/update-user', {
        method: 'POST',
        headers: { cookie: writer.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed by themselves' }),
      })
      expect(self.status).toBe(200)
      expect((await visit(path)).body?.['name']).toBe('Renamed by themselves')
    })

    test('deleting a user shows their posts under the new author', async () => {
      const leaving = await server.userWithRole('author')
      const created = await server.request('/api/posts', {
        method: 'POST',
        headers: { cookie: leaving.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'post',
          slug: newId().toLowerCase(),
          title: 'Inherited',
          contentAst: doc,
          status: 'published',
          publishedAt: LONG_AGO,
        }),
      })
      const post = (await created.json()) as { id: string }
      await visit(`/api/posts/${post.id}`)
      const removed = await send(
        'DELETE',
        `/api/users/${leaving.id}?reassignTo=${users.editor.id}`,
        'super_admin',
      )
      expect(removed.status).toBe(204)
      expect((await visit(`/api/posts/${post.id}`)).body?.['authorId']).toBe(users.editor.id)
    })

    test('deleting a featured image clears it from cached posts', async () => {
      const form = new FormData()
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
      form.append('file', new File([png], 'cover.png'))
      const uploaded = await server.request('/api/media', {
        method: 'POST',
        headers: { cookie: users.editor.cookie },
        body: form,
      })
      expect(uploaded.status).toBe(201)
      const image = (await uploaded.json()) as { id: string }
      const post = await publish({ featuredImageId: image.id })
      expect((await visit(`/api/posts/${post.id}`)).body?.['featuredImageId']).toBe(image.id)

      expect((await send('DELETE', `/api/media/${image.id}`, 'editor')).status).toBe(204)
      expect((await visit(`/api/posts/${post.id}`)).body?.['featuredImageId']).toBeNull()
    })
  })

  describe('races', () => {
    test('a change landing while a response is built is never served as fresh', async () => {
      // A route whose build is interrupted by a change to the very tag it depends on.
      const tag = `race:${newId()}`
      let value = 'old'
      const app = new Hono<AppEnv>()
      app.use(async (c, next) => {
        c.set('runtime', server.runtime)
        c.set('actor', null)
        await next()
      })
      app.get('/race', (c) =>
        cachedJson(c, { key: cacheKey('race', tag), tags: [tag] }, async () => {
          const seen = value
          // The writer commits and invalidates after this read but before the response is stored.
          value = 'new'
          await invalidate(server.handle, [tag])
          return { value: seen }
        }),
      )
      const first = await app.request('/race')
      expect(await first.json()).toEqual({ value: 'old' })
      // The stored entry recorded the version from before the change, so it's already stale.
      const second = await app.request('/race')
      expect(second.headers.get('x-cache')).toBe('miss')
      expect(await second.json()).toEqual({ value: 'new' })
    })
  })
})
