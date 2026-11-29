import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createAdminApi } from '../src/api'
import { AUTOSAVE_DELAY_MS, usePostEditor } from '../src/editor/use-post-editor'
import type { Post } from '../src/queries'

afterEach(() => cleanup())

const basePost = (overrides: Partial<Post> = {}): Post =>
  ({
    id: '01JC3Z8Y9K4M5N6P7Q8R9S0T1V',
    type: 'post',
    slug: 'hello',
    title: 'Hello',
    excerpt: null,
    contentAst: { type: 'doc', content: [] },
    contentHtml: '',
    status: 'draft',
    authorId: 'A',
    featuredImageId: null,
    parentId: null,
    locale: null,
    direction: null,
    meta: {},
    commentsEnabled: true,
    version: 1,
    publishedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }) as Post

/**
 * A server whose answers arrive only when the test says, so a save can be caught mid-flight. It applies
 * patches the way the real one does, trimming titles, and can be told to adjust a field like a plugin.
 */
function scriptedServer(initial: Post) {
  let post = initial
  const requests: { method: string; body: Record<string, unknown> }[] = []
  const pending: (() => void)[] = []
  let adjust: ((patch: Record<string, unknown>) => Record<string, unknown>) | null = null
  let hold = false

  const api = createAdminApi('http://localhost:3000', async (input, init) => {
    const request = new Request(input, init)
    const body = request.method === 'GET' ? {} : ((await request.json()) as Record<string, unknown>)
    requests.push({ method: request.method, body })
    if (hold) await new Promise<void>((resolve) => pending.push(resolve))
    if (request.method === 'PATCH') {
      const { version: _version, ...patch } = body
      const applied = adjust ? adjust(patch) : patch
      post = {
        ...post,
        ...applied,
        ...(typeof applied['title'] === 'string'
          ? { title: (applied['title'] as string).trim() }
          : {}),
        version: post.version + 1,
      } as Post
    }
    return Response.json(post)
  })

  return {
    api,
    requests,
    get post() {
      return post
    },
    holdReplies: (value: boolean) => {
      hold = value
    },
    release: () => {
      for (const resolve of pending.splice(0)) resolve()
    },
    adjustWith: (fn: typeof adjust) => {
      adjust = fn
    },
  }
}

const patches = (server: ReturnType<typeof scriptedServer>) =>
  server.requests.filter((request) => request.method === 'PATCH')

describe('usePostEditor', () => {
  test('text typed while a save is in flight survives the server’s answer', async () => {
    const server = scriptedServer(basePost())
    const { result } = renderHook(() =>
      usePostEditor({ api: server.api, postType: 'post', initial: server.post, canEdit: true }),
    )
    act(() => result.current.update({ title: 'Hello world' }))
    server.holdReplies(true)
    let saving: Promise<boolean> = Promise.resolve(false)
    act(() => {
      saving = result.current.save()
    })
    await waitFor(() => expect(patches(server).length).toBe(1))

    // The author keeps typing before the answer arrives.
    act(() => result.current.update({ title: 'Hello world, again', excerpt: 'Typed meanwhile' }))
    server.release()
    await act(() => saving)

    expect(result.current.draft.title).toBe('Hello world, again')
    expect(result.current.draft.excerpt).toBe('Typed meanwhile')
    // What was typed later is still unsaved, and the next save sends only that.
    expect(result.current.dirty).toBe(true)
    server.holdReplies(false)
    await act(() => result.current.save())
    expect(patches(server).at(-1)?.body).toEqual({
      version: 2,
      title: 'Hello world, again',
      excerpt: 'Typed meanwhile',
    })
    expect(result.current.dirty).toBe(false)
  })

  test('a trailing space the server trims doesn’t leave the post unsaved forever', async () => {
    const server = scriptedServer(basePost())
    const { result } = renderHook(() =>
      usePostEditor({ api: server.api, postType: 'post', initial: server.post, canEdit: true }),
    )
    act(() => result.current.update({ title: 'Hello there ' }))
    await act(() => result.current.save())
    expect(server.post.title).toBe('Hello there')
    // The space stays in the box: the author may be about to type the next word.
    expect(result.current.draft.title).toBe('Hello there ')
    expect(result.current.dirty).toBe(false)
    // And autosave doesn't keep firing.
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 500))
    expect(patches(server).length).toBe(1)
  }, 10_000)

  test('a field a plugin changed is adopted, unless the author changed it meanwhile', async () => {
    const server = scriptedServer(basePost())
    server.adjustWith((patch) => ({ ...patch, excerpt: 'Written by a plugin' }))
    const { result } = renderHook(() =>
      usePostEditor({ api: server.api, postType: 'post', initial: server.post, canEdit: true }),
    )
    act(() => result.current.update({ title: 'Changed' }))
    await act(() => result.current.save())
    expect(result.current.draft.excerpt).toBe('Written by a plugin')
    expect(result.current.dirty).toBe(false)
  })

  test('drafts save themselves, and live posts never do', async () => {
    const draft = scriptedServer(basePost())
    const { result: drafting } = renderHook(() =>
      usePostEditor({ api: draft.api, postType: 'post', initial: draft.post, canEdit: true }),
    )
    act(() => drafting.current.update({ title: 'Autosaved' }))
    await waitFor(() => expect(patches(draft).length).toBe(1), {
      timeout: AUTOSAVE_DELAY_MS + 2000,
    })

    const live = scriptedServer(
      basePost({ status: 'published', publishedAt: '2020-01-01T00:00:00.000Z' }),
    )
    const { result: editingLive } = renderHook(() =>
      usePostEditor({ api: live.api, postType: 'post', initial: live.post, canEdit: true }),
    )
    act(() => editingLive.current.update({ title: 'Half an edit' }))
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 500))
    expect(patches(live).length).toBe(0)
    expect(editingLive.current.dirty).toBe(true)
  }, 15_000)

  test('nothing is sent for someone who can’t edit', async () => {
    const server = scriptedServer(basePost())
    const { result } = renderHook(() =>
      usePostEditor({ api: server.api, postType: 'post', initial: server.post, canEdit: false }),
    )
    act(() => result.current.update({ title: 'Should not save' }))
    expect(await act(() => result.current.save())).toBe(false)
    expect(server.requests.length).toBe(0)
  })
})
