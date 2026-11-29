import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { createMemoryStore } from '../src/cache/store'
import { createSharpProcessor } from '../src/media/sharp'
import { createLocalStorage } from '../src/media/storage-local'
import type { SitePage } from '../src/services/site'
import { MAX_COMMENTS_PER_PAGE, THREADS_PER_PAGE } from '../src/services/site-comments'
import { startTestServer, type TestServer } from './helpers'
import { testPng } from './images'

type Json = Record<string, unknown>
interface Comment {
  id: string
  authorName: string
  content: string
  canReply: boolean
  replies: Comment[]
}
interface Discussion {
  total: number
  page: number
  totalPages: number
  threads: Comment[]
  truncated: boolean
  open: boolean
  requireSignIn: boolean
}

const doc = (...content: Json[]) => ({ type: 'doc', content })
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const ORIGIN = 'http://localhost:3000'

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let dir = ''
  const tag = newId().slice(-5).toLowerCase()

  const send = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await server.request(path, {
      method,
      headers: {
        cookie: admin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  type Created = { id: string; version: number; path: string | null; contentHtml: string }
  const create = (fields: Json) =>
    send<Created>('POST', '/api/posts', {
      type: 'post',
      contentAst: doc(paragraph('Body')),
      ...fields,
    })
  const published = { status: 'published', publishedAt: '2025-06-01T10:00:00Z' }

  const sitePage = async (path: string, commentPage?: number) => {
    const query = new URLSearchParams({ path })
    if (commentPage) query.set('commentPage', String(commentPage))
    const response = await server.request(`/api/site/page?${query}`)
    expect(response.status).toBe(200)
    return (await response.json()) as SitePage
  }
  const discussionAt = async (path: string, commentPage?: number) =>
    ((await sitePage(path, commentPage)).route as unknown as { comments: Discussion | null })
      .comments

  /** Writes comments straight to the database: quicker than the API, and with chosen times. */
  const insertComments = async (
    postId: string,
    rows: {
      id?: string
      parentId?: string | null | undefined
      status?: string
      content: string
      at: number
    }[],
  ) => {
    const { db, schema } = commonQueries(server.handle)
    const ids: string[] = []
    for (const row of rows) {
      const id = row.id ?? newId()
      ids.push(id)
      await db.insert(schema.comments).values({
        id,
        postId,
        parentId: row.parentId ?? null,
        authorName: 'Reader',
        authorEmail: 'reader@example.com',
        content: row.content,
        status: (row.status ?? 'approved') as 'approved',
        createdAt: new Date(Date.UTC(2025, 0, 1) + row.at * 1000),
      })
    }
    return ids
  }

  /** Posts the website's comment form, as a browser would. */
  const postForm = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    server.request('/api/comments/form', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN, ...headers },
      body: new URLSearchParams(fields).toString(),
      redirect: 'manual',
    })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of discussion '))
    server = await startTestServer(
      name,
      {},
      {
        cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 },
        media: {
          storage: createLocalStorage(dir),
          images: createSharpProcessor({ maxPixels: 4_000_000 }),
        },
      },
    )
    await server.setUp()
    admin = await server.signIn('ada@example.com', 'correct horse battery')
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await removeDir(dir)
  })

  describe('comments on the page', () => {
    test('come as threads, oldest first, with held ones left out and their replies kept', async () => {
      const post = await create({ slug: `talk-${tag}`, title: 'Talk', ...published })
      const [first, , held] = await insertComments(post.id, [
        { content: 'First', at: 1 },
        { content: 'Second', at: 2 },
        { content: 'Held', at: 3, status: 'pending' },
      ])
      await insertComments(post.id, [
        { content: 'Reply to first', at: 4, parentId: first },
        // Its parent is held, so it is shown as a thread of its own rather than hidden.
        { content: 'Reply to held', at: 5, parentId: held },
        { content: 'Spam', at: 6, status: 'spam' },
        { content: 'Held reply', at: 7, parentId: first, status: 'pending' },
      ])
      const discussion = await discussionAt(`/2025/06/talk-${tag}`)
      expect(discussion).toMatchObject({
        total: 4,
        page: 1,
        totalPages: 1,
        open: true,
        requireSignIn: false,
      })
      const shape = (comments: Comment[]): unknown =>
        comments.map((comment) => [comment.content, shape(comment.replies)])
      expect(shape(discussion?.threads ?? [])).toEqual([
        ['First', [['Reply to first', []]]],
        ['Second', []],
        ['Reply to held', []],
      ])
      // Nothing private comes along.
      expect(JSON.stringify(discussion)).not.toContain('reader@example.com')
    })

    test('replies stop where the server would refuse them, counting hidden parents', async () => {
      const post = await create({ slug: `deep-${tag}`, title: 'Deep', ...published })
      const ids: string[] = []
      for (let depth = 0; depth < 8; depth += 1) {
        const [id] = await insertComments(post.id, [
          { content: `Level ${depth + 1}`, at: depth, parentId: ids.at(-1) ?? null },
        ])
        ids.push(id as string)
      }
      const flatten = (comments: Comment[]): Comment[] =>
        comments.flatMap((comment) => [comment, ...flatten(comment.replies)])
      const levels = flatten((await discussionAt(`/2025/06/deep-${tag}`))?.threads ?? [])
      expect(levels.map((comment) => [comment.content, comment.canReply])).toEqual([
        ['Level 1', true],
        ['Level 2', true],
        ['Level 3', true],
        ['Level 4', true],
        ['Level 5', true],
        ['Level 6', true],
        ['Level 7', true],
        ['Level 8', false],
      ])
      // Replying to level 7 works and to level 8 is refused, as the page said.
      const reply = (parentId: string) =>
        server.request('/api/comments', {
          method: 'POST',
          headers: { cookie: admin, 'content-type': 'application/json' },
          body: JSON.stringify({ postId: post.id, parentId, content: `Reply to ${parentId}` }),
        })
      expect((await reply(ids[6] as string)).status).toBe(201)
      expect((await reply(ids[7] as string)).status).toBe(400)

      // Hiding level 3 lifts level 4 to the top, but it is still 4 deep for replying.
      await send('PATCH', `/api/comments/${ids[2]}`, { status: 'spam' })
      const after = await discussionAt(`/2025/06/deep-${tag}`)
      const lifted = after?.threads.find((comment) => comment.content === 'Level 4')
      expect(lifted).toBeDefined()
      const below = flatten(lifted ? [lifted] : [])
      expect(below.find((comment) => comment.content === 'Level 8')?.canReply).toBe(false)
    })

    test('are paged by thread, and a page past the end shows the last', async () => {
      const post = await create({ slug: `busy-${tag}`, title: 'Busy', ...published })
      const roots = await insertComments(
        post.id,
        Array.from({ length: THREADS_PER_PAGE + 3 }, (_, n) => ({
          content: `Thread ${n + 1}`,
          at: n,
        })),
      )
      await insertComments(post.id, [{ content: 'Reply on page 1', at: 1000, parentId: roots[0] }])
      const first = await discussionAt(`/2025/06/busy-${tag}`)
      expect(first).toMatchObject({ total: THREADS_PER_PAGE + 4, page: 1, totalPages: 2 })
      expect(first?.threads.length).toBe(THREADS_PER_PAGE)
      expect(first?.threads[0]?.replies.map((reply) => reply.content)).toEqual(['Reply on page 1'])
      const second = await discussionAt(`/2025/06/busy-${tag}`, 2)
      expect(second?.threads.map((comment) => comment.content)).toEqual([
        `Thread ${THREADS_PER_PAGE + 1}`,
        `Thread ${THREADS_PER_PAGE + 2}`,
        `Thread ${THREADS_PER_PAGE + 3}`,
      ])
      expect((await discussionAt(`/2025/06/busy-${tag}`, 99))?.page).toBe(2)
    })

    test('a page holds a bounded number of replies, and says when it left some out', async () => {
      const post = await create({ slug: `flood-${tag}`, title: 'Flood', ...published })
      const [root] = await insertComments(post.id, [{ content: 'Root', at: 0 }])
      const { db, schema } = commonQueries(server.handle)
      const replies = Array.from({ length: MAX_COMMENTS_PER_PAGE + 5 }, (_, n) => ({
        id: newId(),
        postId: post.id,
        parentId: root as string,
        authorName: 'Reader',
        authorEmail: 'reader@example.com',
        content: `Reply ${n}`,
        status: 'approved' as const,
        createdAt: new Date(Date.UTC(2025, 0, 2) + n * 1000),
      }))
      // In slices, since D1 allows 100 bound parameters a statement.
      for (let start = 0; start < replies.length; start += 10) {
        await db.insert(schema.comments).values(replies.slice(start, start + 10))
      }
      const discussion = await discussionAt(`/2025/06/flood-${tag}`)
      expect(discussion?.truncated).toBe(true)
      expect(discussion?.threads[0]?.replies.length).toBe(MAX_COMMENTS_PER_PAGE - 1)

      // Exactly full is not truncated: nothing was left out. Looking for more asks about every
      // reply at once, which D1 only allows in slices.
      const full = await create({ slug: `full-${tag}`, title: 'Full', ...published })
      const [fullRoot] = await insertComments(full.id, [{ content: 'Root', at: 0 }])
      const exact = replies.slice(0, MAX_COMMENTS_PER_PAGE - 1).map((reply) => ({
        ...reply,
        id: newId(),
        postId: full.id,
        parentId: fullRoot as string,
      }))
      for (let start = 0; start < exact.length; start += 10) {
        await db.insert(schema.comments).values(exact.slice(start, start + 10))
      }
      const fits = await discussionAt(`/2025/06/full-${tag}`)
      expect(fits?.truncated).toBe(false)
      expect(fits?.threads[0]?.replies.length).toBe(MAX_COMMENTS_PER_PAGE - 1)
    }, 120_000)

    test('a menu may link to any number of posts', async () => {
      const page = await create({
        type: 'page',
        slug: `linked-${tag}`,
        title: 'Linked',
        ...published,
      })
      const item = (postId: string) => ({
        id: newId(),
        label: 'Link',
        target: { kind: 'post', postId },
        openInNewTab: false,
        children: [],
      })
      // Most point at posts that don't exist, which are left out, but every one is looked up.
      const items = [item(page.id), ...Array.from({ length: 150 }, () => item(newId()))]
      const previous = await send<{ value: unknown }>('GET', '/api/settings/nav.menus')
      await send('PUT', '/api/settings/nav.menus', { value: { footer: items } })
      try {
        const { menus } = await sitePage('/')
        expect(menus['footer']).toEqual([
          { label: 'Link', href: `/linked-${tag}`, openInNewTab: false, children: [] },
        ])
      } finally {
        await send('PUT', '/api/settings/nav.menus', { value: previous.value })
      }
    })

    test('pages have none, and a post with comments turned off shows them closed', async () => {
      const page = await create({
        type: 'page',
        slug: `quiet-${tag}`,
        title: 'Quiet',
        ...published,
      })
      expect(await discussionAt(`/quiet-${tag}`)).toBeNull()
      expect(page.path).toBe(`/quiet-${tag}`)
      const post = await create({
        slug: `closed-${tag}`,
        title: 'Closed',
        commentsEnabled: false,
        ...published,
      })
      await insertComments(post.id, [{ content: 'From before', at: 0 }])
      const discussion = await discussionAt(`/2025/06/closed-${tag}`)
      expect(discussion?.open).toBe(false)
      expect(discussion?.threads.map((comment) => comment.content)).toEqual(['From before'])
    })

    test('a newly approved comment shows at once, though the page was cached', async () => {
      const post = await create({ slug: `fresh-${tag}`, title: 'Fresh', ...published })
      expect((await discussionAt(`/2025/06/fresh-${tag}`))?.total).toBe(0)
      const [id] = await insertComments(post.id, [{ content: 'Waiting', at: 0, status: 'pending' }])
      await send('PATCH', `/api/comments/${id}`, { status: 'approved' })
      expect((await discussionAt(`/2025/06/fresh-${tag}`))?.total).toBe(1)
      await send('DELETE', `/api/comments/${id}`)
      expect((await discussionAt(`/2025/06/fresh-${tag}`))?.total).toBe(0)
    })
  })

  describe('the comment form', () => {
    let postId = ''
    let path = ''
    beforeAll(async () => {
      const post = await create({ slug: `form-${tag}`, title: 'Form', ...published })
      postId = post.id
      path = post.path as string
    })
    const guest = (fields: Record<string, string> = {}) => ({
      postId,
      content: `Nice post ${newId()}`,
      authorName: 'Grace',
      authorEmail: 'grace@example.com',
      ...fields,
    })

    test('a guest’s comment is held, and they are sent back to the form to hear so', async () => {
      const response = await postForm(guest())
      expect(response.status).toBe(303)
      expect(response.headers.get('location')).toBe(`${path}?comment=pending#respond`)
    })

    test('a moderator’s comment goes straight up, and they land on it', async () => {
      const response = await postForm(
        { postId, content: `From the editor ${newId()}` },
        { cookie: admin },
      )
      expect(response.status).toBe(303)
      const location = response.headers.get('location') ?? ''
      expect(location).toMatch(new RegExp(`^${path}\\?comment=approved#comment-[0-9A-Z]{26}$`))
      const id = location.split('#comment-')[1]
      const discussion = await discussionAt(path)
      expect(discussion?.threads.some((comment) => comment.id === id)).toBe(true)
    })

    test('problems come back as codes for the theme, keeping the reply target', async () => {
      const [parent] = await insertComments(postId, [{ content: 'Parent', at: 0 }])
      const missingEmail = await postForm(guest({ authorEmail: '', parentId: parent as string }))
      expect(missingEmail.headers.get('location')).toBe(
        `${path}?comment_error=author_required&replyto=${parent}#respond`,
      )
      const badEmail = await postForm(guest({ authorEmail: 'not an email' }))
      expect(badEmail.headers.get('location')).toBe(`${path}?comment_error=invalid_comment#respond`)
      const empty = await postForm(guest({ content: '   ' }))
      expect(empty.headers.get('location')).toBe(`${path}?comment_error=invalid_comment#respond`)
    })

    test('a bot that fills the hidden field is told the same as a person, and nothing is saved', async () => {
      const content = `Buy now ${newId()}`
      const response = await postForm(guest({ content, website: 'https://spam.example' }))
      expect(response.headers.get('location')).toBe(`${path}?comment=pending#respond`)
      const { db, schema } = commonQueries(server.handle)
      const rows = await db.select().from(schema.comments)
      expect(rows.some((row) => row.content === content)).toBe(false)
    })

    test('a closed post says so; a missing or unpublished one is a 404', async () => {
      const closed = await create({
        slug: `shut-${tag}`,
        title: 'Shut',
        commentsEnabled: false,
        ...published,
      })
      const response = await postForm(guest({ postId: closed.id }))
      expect(response.headers.get('location')).toBe(
        `${closed.path}?comment_error=comments_closed#respond`,
      )
      const draft = await create({ slug: `draft-form-${tag}`, title: 'Draft' })
      expect((await postForm(guest({ postId: draft.id }))).status).toBe(404)
      expect((await postForm(guest({ postId: newId() }))).status).toBe(404)
      expect((await postForm(guest({ postId: 'nonsense' }))).status).toBe(404)
    })

    test('the form’s script gets the same outcome as JSON, to show problems in place', async () => {
      const ok = await postForm(guest(), { accept: 'application/json' })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ location: `${path}?comment=pending#respond` })
      const bad = await postForm(guest({ authorEmail: 'nope' }), { accept: 'application/json' })
      expect(await bad.json()).toEqual({
        location: `${path}?comment_error=invalid_comment#respond`,
      })
    })

    test('another site can’t post it for a visitor', async () => {
      const response = await postForm(guest(), { origin: 'https://evil.example' })
      expect(response.status).toBe(403)
    })

    test('a comment on a later page lands on that page', async () => {
      const busy = await create({ slug: `later-${tag}`, title: 'Later', ...published })
      await insertComments(
        busy.id,
        Array.from({ length: THREADS_PER_PAGE }, (_, n) => ({ content: `Old ${n}`, at: n })),
      )
      const response = await postForm(
        { postId: busy.id, content: `Newest ${newId()}` },
        { cookie: admin },
      )
      expect(response.headers.get('location')).toMatch(
        new RegExp(`^${busy.path}\\?cpage=2&comment=approved#comment-`),
      )
    })
  })

  describe('post addresses', () => {
    test('every post response says where the post lives', async () => {
      const post = await create({ slug: `where-${tag}`, title: 'Where', ...published })
      expect(post.path).toBe(`/2025/06/where-${tag}`)
      expect((await send<Created>('GET', `/api/posts/${post.id}`)).path).toBe(post.path)
      const list = await send<{ items: { id: string; path: string | null }[] }>(
        'GET',
        '/api/posts?type=post&limit=100',
      )
      expect(list.items.find((item) => item.id === post.id)?.path).toBe(post.path)
      // A draft blog post has no address yet: it depends on the month it's published in.
      expect((await create({ slug: `undated-${tag}`, title: 'Undated' })).path).toBeNull()
    })

    test('renaming a parent page moves the cached address of every page under it', async () => {
      // A draft parent too: its published children's addresses run through it.
      const parent = await create({ type: 'page', slug: `draftparent-${tag}`, title: 'Parent' })
      const child = await create({
        type: 'page',
        slug: 'child',
        title: 'Child',
        parentId: parent.id,
        ...published,
      })
      const anonymous = async () => {
        const response = await server.request(`/api/posts/${child.id}`)
        return ((await response.json()) as { path: string }).path
      }
      expect(await anonymous()).toBe(`/draftparent-${tag}/child`)
      // Cached now. Renaming the parent must clear it.
      await anonymous()
      await send('PATCH', `/api/posts/${parent.id}`, {
        version: parent.version,
        slug: `renamed-${tag}`,
      })
      expect(await anonymous()).toBe(`/renamed-${tag}/child`)
      const { route } = await sitePage(`/renamed-${tag}/child`)
      expect(route.kind).toBe('post')
    })

    test('deleting a parent moves its children up, unless one would take an address in use', async () => {
      const top = await create({ type: 'page', slug: `team-${tag}`, title: 'Team', ...published })
      const parent = await create({
        type: 'page',
        slug: `group-${tag}`,
        title: 'Group',
        ...published,
      })
      const clashing = await create({
        type: 'page',
        slug: `team-${tag}`,
        title: 'Nested team',
        parentId: parent.id,
        ...published,
      })
      const refused = await server.request(`/api/posts/${parent.id}`, {
        method: 'DELETE',
        headers: { cookie: admin },
      })
      expect(refused.status).toBe(409)
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
        'children_would_clash',
      )

      const reserved = await create({
        type: 'page',
        slug: `holder-${tag}`,
        title: 'Holder',
        ...published,
      })
      await create({
        type: 'page',
        slug: 'feed',
        title: 'Feed',
        parentId: reserved.id,
        ...published,
      })
      const alsoRefused = await server.request(`/api/posts/${reserved.id}`, {
        method: 'DELETE',
        headers: { cookie: admin },
      })
      expect(alsoRefused.status).toBe(409)

      // Rename the clashing child, and the delete goes through, moving it up.
      await send('PATCH', `/api/posts/${clashing.id}`, {
        version: clashing.version,
        slug: `crew-${tag}`,
      })
      expect((await sitePage(`/group-${tag}/crew-${tag}`)).route.kind).toBe('post')
      await send('DELETE', `/api/posts/${parent.id}`)
      expect((await sitePage(`/crew-${tag}`)).route.kind).toBe('post')
      expect((await sitePage(`/group-${tag}/crew-${tag}`)).route.kind).toBe('notFound')
      expect(top.path).toBe(`/team-${tag}`)
    })
  })

  test('images from the library are written as pictures with their resized copies', async () => {
    const form = new FormData()
    form.append('file', new File([await testPng(900, 300)], 'wide.png', { type: 'image/png' }))
    const upload = await server.request('/api/media', {
      method: 'POST',
      headers: { cookie: admin },
      body: form,
    })
    expect(upload.status).toBe(201)
    const media = (await upload.json()) as { id: string; url: string }
    const post = await create({
      slug: `pictures-${tag}`,
      title: 'Pictures',
      contentAst: doc(
        { type: 'image', attrs: { src: media.url, alt: 'Wide', mediaId: media.id } },
        { type: 'image', attrs: { src: 'https://elsewhere.example/a.png', alt: 'Linked' } },
      ),
    })
    expect(post.contentHtml).toContain('<picture><source type="image/avif" srcset="')
    expect(post.contentHtml).toMatch(
      /<source type="image\/webp" srcset="[^"]*-320w\.webp 320w, [^"]*-640w\.webp 640w, [^"]*-900w\.webp 900w" sizes="auto, 100vw">/,
    )
    expect(post.contentHtml).toContain('alt="Wide" width="900" height="300"')
    expect(post.contentHtml).toContain('<img src="https://elsewhere.example/a.png" alt="Linked"')
    expect(post.contentHtml.match(/<picture>/g)?.length).toBe(1)
  })
})
