import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { definePlugin } from '@funa-cms/core-sdk'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { MAX_TERMS_PER_POST, newId, type Role } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { startTestServer, type TestServer } from './helpers'

const LONG_AGO = '2020-01-02T03:04:05.678Z'
const doc = { type: 'doc', content: [] }

type Json = Record<string, unknown>
interface TermRow {
  id: string
  slug: string
  name: string
  parentId: string | null
}

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  const users = {} as Record<Role, { id: string; cookie: string }>

  const send = (method: string, path: string, role: Role | 'anon', body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        ...(role === 'anon' ? {} : { cookie: users[role].cookie }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const uniqueSlug = () => `t${newId().toLowerCase()}`

  const makeTerm = async (taxonomy: string, overrides: Json = {}, role: Role = 'editor') => {
    const response = await send('POST', `/api/taxonomies/${taxonomy}/terms`, role, {
      name: 'A term',
      slug: uniqueSlug(),
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as TermRow
  }

  const makePost = async (overrides: Json = {}, role: Role = 'author') => {
    const response = await send('POST', '/api/posts', role, {
      type: 'post',
      slug: newId().toLowerCase(),
      title: 'Post',
      contentAst: doc,
      status: 'published',
      publishedAt: LONG_AGO,
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as { id: string; version: number }
  }

  const tag = (postId: string, termIds: string[], role: Role | 'anon' = 'author') =>
    send('PUT', `/api/posts/${postId}/terms`, role, { termIds })

  const postsIn = async (termId: string) => {
    const response = await send('GET', `/api/posts?term=${termId}`, 'anon')
    return ((await response.json()) as { items: { id: string }[] }).items.map((post) => post.id)
  }

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    for (const role of ['super_admin', 'editor', 'author', 'contributor', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
  }, 60_000)

  afterAll(() => server.stop())

  describe('taxonomies', () => {
    test('categories and tags exist from setup, and anyone can list them', async () => {
      const response = await send('GET', '/api/taxonomies', 'anon')
      const { items } = (await response.json()) as { items: { slug: string }[] }
      const slugs = items.map((item) => item.slug)
      expect(slugs).toContain('category')
      expect(slugs).toContain('tag')
    })

    test('a custom taxonomy can be created, changed and removed', async () => {
      const slug = uniqueSlug()
      const created = await send('POST', '/api/taxonomies', 'editor', {
        slug,
        name: 'Genres',
        hierarchical: true,
        postTypes: ['post'],
      })
      expect(created.status).toBe(201)

      const renamed = await send('PATCH', `/api/taxonomies/${slug}`, 'editor', { name: 'Styles' })
      expect(((await renamed.json()) as { name: string }).name).toBe('Styles')

      await makeTerm(slug)
      expect((await send('DELETE', `/api/taxonomies/${slug}`, 'editor')).status).toBe(204)
      expect((await send('GET', `/api/taxonomies/${slug}`, 'anon')).status).toBe(404)
    })

    test.each(['subscriber', 'contributor', 'author'] as const)(
      '%s can’t create, change or remove one',
      async (role) => {
        const body = { slug: uniqueSlug(), name: 'x', postTypes: ['post'] }
        expect((await send('POST', '/api/taxonomies', role, body)).status).toBe(403)
        expect((await send('PATCH', '/api/taxonomies/tag', role, { name: 'x' })).status).toBe(403)
        expect((await send('DELETE', '/api/taxonomies/tag', role)).status).toBe(403)
      },
    )

    test.each(['category', 'tag'])('%s can’t be deleted, and keeps its terms', async (slug) => {
      const response = await send('DELETE', `/api/taxonomies/${slug}`, 'super_admin')
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('taxonomy_protected')
      expect((await send('GET', `/api/taxonomies/${slug}`, 'anon')).status).toBe(200)
    })

    test('a duplicate slug is a clear conflict', async () => {
      const response = await send('POST', '/api/taxonomies', 'editor', {
        slug: 'tag',
        name: 'x',
        postTypes: ['post'],
      })
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('slug_taken')
    })

    test('the slug can’t be changed', async () => {
      const response = await send('PATCH', '/api/taxonomies/tag', 'editor', { slug: 'other' })
      expect(response.status).toBe(400)
    })

    test('a taxonomy with nested terms can’t be flattened until they’re moved', async () => {
      const slug = uniqueSlug()
      await send('POST', '/api/taxonomies', 'editor', {
        slug,
        name: 'x',
        hierarchical: true,
        postTypes: ['post'],
      })
      const parent = await makeTerm(slug)
      const child = await makeTerm(slug, { parentId: parent.id })

      const refused = await send('PATCH', `/api/taxonomies/${slug}`, 'editor', {
        hierarchical: false,
      })
      expect(refused.status).toBe(409)
      expect(await errorCode(refused)).toBe('taxonomy_has_nested_terms')

      await send('PATCH', `/api/terms/${child.id}`, 'editor', { parentId: null })
      const flattened = await send('PATCH', `/api/taxonomies/${slug}`, 'editor', {
        hierarchical: false,
      })
      expect(flattened.status).toBe(200)
    })

    test('a plugin’s taxonomy is created at startup, and can’t be deleted', async () => {
      const slug = `plugin-${uniqueSlug()}`.slice(0, 40)
      server.runtime.content.registerTaxonomy({ slug, name: 'Venues', postTypes: ['post'] })
      const { db, schema } = commonQueries(server.handle)
      await db
        .insert(schema.taxonomies)
        .values({ slug, name: 'Venues', postTypes: ['post'] })
        .onConflictDoNothing()
      const response = await send('DELETE', `/api/taxonomies/${slug}`, 'super_admin')
      expect(response.status).toBe(409)
    })
  })

  describe('terms', () => {
    test('a slug is made from the name, including in other scripts', async () => {
      const name = `مرحبا ${uniqueSlug()}`
      const response = await send('POST', '/api/taxonomies/tag/terms', 'editor', { name })
      expect(response.status).toBe(201)
      const term = (await response.json()) as TermRow
      expect(term.slug).toStartWith('مرحبا-')
    })

    test('a name with nothing usable in it needs an explicit slug', async () => {
      const response = await send('POST', '/api/taxonomies/tag/terms', 'editor', { name: '!!!' })
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('slug_required')
    })

    test('a duplicate slug within a taxonomy conflicts, and is fine across taxonomies', async () => {
      const slug = uniqueSlug()
      await makeTerm('tag', { slug })
      const response = await send('POST', '/api/taxonomies/tag/terms', 'editor', {
        name: 'x',
        slug,
      })
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('slug_taken')
      expect((await makeTerm('category', { slug })).slug).toBe(slug)
    })

    test('writers can add tags while writing, but not reshape categories', async () => {
      expect((await makeTerm('tag', {}, 'contributor')).id).toBeString()
      const category = await send('POST', '/api/taxonomies/category/terms', 'author', { name: 'x' })
      expect(category.status).toBe(403)
      const subscriber = await send('POST', '/api/taxonomies/tag/terms', 'subscriber', {
        name: 'x',
      })
      expect(subscriber.status).toBe(403)
      const anon = await send('POST', '/api/taxonomies/tag/terms', 'anon', { name: 'x' })
      expect(anon.status).toBe(401)
    })

    test('writers can’t rename or delete terms', async () => {
      const term = await makeTerm('tag')
      expect((await send('PATCH', `/api/terms/${term.id}`, 'author', { name: 'x' })).status).toBe(
        403,
      )
      expect((await send('DELETE', `/api/terms/${term.id}`, 'author')).status).toBe(403)
    })

    test('a term can be renamed, and its slug conflict is reported', async () => {
      const first = await makeTerm('tag')
      const second = await makeTerm('tag')
      const renamed = await send('PATCH', `/api/terms/${second.id}`, 'editor', { name: 'Renamed' })
      expect(((await renamed.json()) as TermRow).name).toBe('Renamed')
      const clash = await send('PATCH', `/api/terms/${second.id}`, 'editor', { slug: first.slug })
      expect(clash.status).toBe(409)
    })

    test('anyone can read them, and lists page through by slug', async () => {
      const slug = uniqueSlug()
      await send('POST', '/api/taxonomies', 'editor', { slug, name: 'x', postTypes: ['post'] })
      const made: string[] = []
      for (let i = 0; i < 5; i += 1) made.push((await makeTerm(slug)).slug)

      const walked: string[] = []
      let after = ''
      for (let page = 0; page < 5; page += 1) {
        const response = await send(
          'GET',
          `/api/taxonomies/${slug}/terms?limit=2${after ? `&after=${after}` : ''}`,
          'anon',
        )
        const body = (await response.json()) as { items: TermRow[]; nextAfter: string | null }
        walked.push(...body.items.map((term) => term.slug))
        if (!body.nextAfter) break
        after = body.nextAfter
      }
      expect(walked).toEqual([...made].sort())
    })

    test('a missing taxonomy or term is a 404', async () => {
      expect((await send('GET', '/api/taxonomies/nope/terms', 'anon')).status).toBe(404)
      expect((await send('GET', `/api/terms/${newId()}`, 'anon')).status).toBe(404)
    })
  })

  describe('nesting', () => {
    test('only hierarchical taxonomies allow a parent', async () => {
      const parent = await makeTerm('tag')
      const response = await send('POST', '/api/taxonomies/tag/terms', 'editor', {
        name: 'x',
        parentId: parent.id,
      })
      expect(await errorCode(response)).toBe('not_hierarchical')
    })

    test('a parent must exist, in the same taxonomy', async () => {
      const elsewhere = await makeTerm('tag')
      for (const parentId of [newId(), elsewhere.id]) {
        const response = await send('POST', '/api/taxonomies/category/terms', 'editor', {
          name: 'x',
          parentId,
        })
        expect(await errorCode(response)).toBe('parent_not_found')
      }
    })

    test('a term can’t move under itself or its descendants', async () => {
      const top = await makeTerm('category')
      const middle = await makeTerm('category', { parentId: top.id })
      const leaf = await makeTerm('category', { parentId: middle.id })
      for (const parentId of [top.id, middle.id, leaf.id]) {
        const response = await send('PATCH', `/api/terms/${top.id}`, 'editor', { parentId })
        expect(response.status).toBe(400)
        expect(await errorCode(response)).toBe('parent_cycle')
      }
    })

    test('deleting a term moves its children up to its parent', async () => {
      const world = await makeTerm('category')
      const europe = await makeTerm('category', { parentId: world.id })
      const france = await makeTerm('category', { parentId: europe.id })
      expect((await send('DELETE', `/api/terms/${europe.id}`, 'editor')).status).toBe(204)
      const moved = (await (await send('GET', `/api/terms/${france.id}`, 'anon')).json()) as TermRow
      expect(moved.parentId).toBe(world.id)
    })

    test('deleting a top-level term moves its children to the top', async () => {
      const top = await makeTerm('category')
      const child = await makeTerm('category', { parentId: top.id })
      await send('DELETE', `/api/terms/${top.id}`, 'editor')
      const moved = (await (await send('GET', `/api/terms/${child.id}`, 'anon')).json()) as TermRow
      expect(moved.parentId).toBeNull()
    })

    test('a parent’s children can be listed', async () => {
      const top = await makeTerm('category')
      const child = await makeTerm('category', { parentId: top.id })
      await makeTerm('category')
      const response = await send('GET', `/api/taxonomies/category/terms?parent=${top.id}`, 'anon')
      const { items } = (await response.json()) as { items: TermRow[] }
      expect(items.map((term) => term.id)).toEqual([child.id])
    })
  })

  describe('assigning terms to posts', () => {
    test('replaces the whole set, keeping the order given', async () => {
      const post = await makePost()
      const a = await makeTerm('tag')
      const b = await makeTerm('tag')
      const c = await makeTerm('tag')
      await tag(post.id, [a.id, b.id])

      const response = await tag(post.id, [c.id, a.id])
      expect(response.status).toBe(200)
      const { items } = (await response.json()) as { items: TermRow[] }
      expect(items.map((term) => term.id)).toEqual([c.id, a.id])

      const read = await send('GET', `/api/posts/${post.id}/terms`, 'anon')
      const stored = (await read.json()) as { items: (TermRow & { taxonomy: string })[] }
      expect(stored.items.map((term) => term.id)).toEqual([c.id, a.id])
      expect(stored.items[0]?.taxonomy).toBe('tag')
    })

    test('an empty list clears them', async () => {
      const post = await makePost()
      const term = await makeTerm('tag')
      await tag(post.id, [term.id])
      const response = await tag(post.id, [])
      expect(((await response.json()) as { items: unknown[] }).items).toEqual([])
    })

    test('doesn’t touch the post’s version or history', async () => {
      const post = await makePost()
      await tag(post.id, [(await makeTerm('tag')).id])
      const stored = (await (await send('GET', `/api/posts/${post.id}`, 'anon')).json()) as {
        version: number
      }
      expect(stored.version).toBe(post.version)
    })

    test('a missing term changes nothing, even when the others are fine', async () => {
      const post = await makePost()
      const kept = await makeTerm('tag')
      await tag(post.id, [kept.id])
      const response = await tag(post.id, [(await makeTerm('tag')).id, newId()])
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('term_not_found')
      const { items } = (await (
        await send('GET', `/api/posts/${post.id}/terms`, 'anon')
      ).json()) as {
        items: TermRow[]
      }
      expect(items.map((term) => term.id)).toEqual([kept.id])
    })

    test('a taxonomy only applies to its own post types', async () => {
      const page = await makePost({ type: 'page' })
      const response = await tag(page.id, [(await makeTerm('tag')).id])
      expect(await errorCode(response)).toBe('term_not_allowed')
    })

    test('repeats and oversized lists are refused', async () => {
      const post = await makePost()
      const term = await makeTerm('tag')
      expect((await tag(post.id, [term.id, term.id])).status).toBe(400)
      const tooMany = Array.from({ length: MAX_TERMS_PER_POST + 1 }, () => newId())
      expect((await tag(post.id, tooMany)).status).toBe(400)
    })

    test('the largest allowed list works, including on D1 with its bound value limit', async () => {
      const post = await makePost()
      const ids: string[] = []
      for (let i = 0; i < MAX_TERMS_PER_POST; i += 1) ids.push((await makeTerm('tag')).id)
      const response = await tag(post.id, ids)
      expect(response.status).toBe(200)
      expect(((await response.json()) as { items: unknown[] }).items.length).toBe(ids.length)
    }, 30_000)

    test('only someone who can edit the post may change its terms', async () => {
      const post = await makePost({ status: 'draft', publishedAt: null })
      const term = await makeTerm('tag')
      expect((await tag(post.id, [term.id], 'anon')).status).toBe(401)
      expect((await tag(post.id, [term.id], 'subscriber')).status).toBe(404)
      expect((await tag(post.id, [term.id], 'contributor')).status).toBe(404)
      expect((await tag(post.id, [term.id], 'editor')).status).toBe(200)

      const live = await makePost()
      expect((await tag(live.id, [term.id], 'contributor')).status).toBe(403)
    })

    test('a draft’s terms stay hidden with it', async () => {
      const post = await makePost({ status: 'draft', publishedAt: null })
      expect((await send('GET', `/api/posts/${post.id}/terms`, 'anon')).status).toBe(404)
    })

    test('deleting a term leaves its posts in place', async () => {
      const post = await makePost()
      const term = await makeTerm('tag')
      await tag(post.id, [term.id])
      await send('DELETE', `/api/terms/${term.id}`, 'editor')
      expect((await send('GET', `/api/posts/${post.id}`, 'anon')).status).toBe(200)
      const { items } = (await (
        await send('GET', `/api/posts/${post.id}/terms`, 'anon')
      ).json()) as {
        items: unknown[]
      }
      expect(items).toEqual([])
    })
  })

  describe('listing posts by term', () => {
    test('finds posts directly in a term', async () => {
      const term = await makeTerm('tag')
      const post = await makePost()
      await makePost()
      await tag(post.id, [term.id])
      expect(await postsIn(term.id)).toEqual([post.id])
    })

    test('a parent category includes everything nested under it', async () => {
      const world = await makeTerm('category')
      const europe = await makeTerm('category', { parentId: world.id })
      const france = await makeTerm('category', { parentId: europe.id })
      const other = await makeTerm('category')

      const inWorld = await makePost()
      const inFrance = await makePost()
      const inOther = await makePost()
      await tag(inWorld.id, [world.id])
      await tag(inFrance.id, [france.id])
      await tag(inOther.id, [other.id])

      expect((await postsIn(world.id)).sort()).toEqual([inWorld.id, inFrance.id].sort())
      expect(await postsIn(europe.id)).toEqual([inFrance.id])
      expect(await postsIn(other.id)).toEqual([inOther.id])
    })

    test('a post in both a parent and its child appears once', async () => {
      const parent = await makeTerm('category')
      const child = await makeTerm('category', { parentId: parent.id })
      const post = await makePost()
      await tag(post.id, [parent.id, child.id])
      expect(await postsIn(parent.id)).toEqual([post.id])
    })

    test('a loop in the data can’t hang the query', async () => {
      const a = await makeTerm('category')
      const b = await makeTerm('category', { parentId: a.id })
      const { db, schema } = commonQueries(server.handle)
      await db.update(schema.terms).set({ parentId: b.id }).where(eq(schema.terms.id, a.id))
      const post = await makePost()
      await tag(post.id, [b.id])
      expect(await postsIn(a.id)).toEqual([post.id])
    })

    test('drafts stay hidden from visitors, whatever term they’re in', async () => {
      const term = await makeTerm('tag')
      const draft = await makePost({ status: 'draft', publishedAt: null })
      await tag(draft.id, [term.id])
      expect(await postsIn(term.id)).toEqual([])

      const asEditor = await send('GET', `/api/posts?term=${term.id}&order=updated`, 'editor')
      const { items } = (await asEditor.json()) as { items: { id: string }[] }
      expect(items.map((post) => post.id)).toEqual([draft.id])
    })

    test('a term with no posts, or that doesn’t exist, is simply empty', async () => {
      expect(await postsIn((await makeTerm('tag')).id)).toEqual([])
      expect(await postsIn(newId())).toEqual([])
    })
  })

  describe('plugin taxonomies at startup', () => {
    test('they appear after the runtime loads, and a rename survives a restart', async () => {
      const { createRuntime } = await import('../src/runtime')
      const slug = `venue${newId().toLowerCase()}`.slice(0, 40)
      const plugin = definePlugin({
        slug: 'venues',
        name: 'Venues',
        version: '1.0.0',
        apiVersion: 1,
        setup({ content }) {
          content.registerTaxonomy({ slug, name: 'Venues', postTypes: ['post'] })
        },
      })
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.settings)
        .set({ value: [{ slug: 'venues', options: {} }] })
        .where(eq(schema.settings.key, 'plugins.active'))
      try {
        const options = {
          handle: server.handle,
          config: server.config,
          installedPlugins: [plugin],
          quiet: true,
        }
        await createRuntime(options)
        const created = await send('GET', `/api/taxonomies/${slug}`, 'anon')
        expect(((await created.json()) as { name: string }).name).toBe('Venues')

        await send('PATCH', `/api/taxonomies/${slug}`, 'editor', { name: 'Places' })
        await createRuntime(options)
        const kept = await send('GET', `/api/taxonomies/${slug}`, 'anon')
        expect(((await kept.json()) as { name: string }).name).toBe('Places')
      } finally {
        await db
          .update(schema.settings)
          .set({ value: [] })
          .where(eq(schema.settings.key, 'plugins.active'))
      }
    })
  })
})
