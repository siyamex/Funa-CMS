import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { newId, type Role } from '@funa-cms/shared'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

afterEach(() => {
  cleanup()
})

const LONG_AGO = '2020-01-02T03:04:05.678Z'
const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
})

interface ServerPost {
  id: string
  title: string
  slug: string
  status: string
  version: number
  authorId: string
  parentId: string | null
  publishedAt: string | null
  contentAst: { content: { content?: { text?: string }[] }[] }
}

let server: TestServer
const cookies = {} as Record<Role, string>
const ids = {} as Record<Role, string>

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  for (const role of ['editor', 'author', 'contributor'] as const) {
    const user = await server.userWithRole(role)
    cookies[role] = user.cookie
    ids[role] = user.id
  }
})
afterAll(() => server.stop())

const api = async <T,>(method: string, path: string, role: Role, body?: unknown): Promise<T> => {
  const response = await server.request(path, {
    method,
    headers: {
      cookie: cookies[role],
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return (response.status === 204 ? undefined : await response.json()) as T
}

const createPost = (role: Role, overrides: Record<string, unknown> = {}) =>
  api<ServerPost>('POST', '/api/posts', role, {
    type: 'post',
    slug: newId().toLowerCase(),
    title: 'Server post',
    contentAst: doc('Hello'),
    ...overrides,
  })

const getPost = (id: string) => api<ServerPost>('GET', `/api/posts/${id}`, 'super_admin')

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

const openEditor = async (role: Role, path: string) => {
  const view = openAdmin(browserAs(role), path)
  await screen.findByRole('complementary', { name: /settings/ })
  return view
}

/** The TipTap editor behind the content area. Typing into contenteditable isn't reliable in tests. */
function contentEditor() {
  const element = document.querySelector('.ProseMirror') as
    | (HTMLElement & {
        editor?: { commands: { setContent: (doc: unknown, options?: unknown) => void } }
      })
    | null
  if (!element?.editor) throw new Error('The content editor is not on the page')
  return element.editor
}

const setContent = (text: string) =>
  act(() => contentEditor().commands.setContent(doc(text), { emitUpdate: true }))

const titleBox = () => screen.getByLabelText('Title') as HTMLTextAreaElement
const setTitle = async (value: string) => {
  await userEvent.clear(titleBox())
  await userEvent.type(titleBox(), value)
}
const textOf = (post: ServerPost) =>
  post.contentAst.content
    .flatMap((block) => block.content ?? [])
    .map((node) => node.text)
    .join('')

describe('navigation and lists', () => {
  test('each role sees the content types it can write', async () => {
    openAdmin(browserAs('contributor'))
    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    await within(nav).findByRole('link', { name: 'Posts' })
    expect(within(nav).getByRole('link', { name: 'Pages' })).toBeTruthy()
  })

  test('the list shows titles, statuses and authors, filters by status and searches', async () => {
    const tag = newId().slice(-6).toLowerCase()
    await createPost('author', {
      title: `Published ${tag}`,
      status: 'published',
      publishedAt: LONG_AGO,
    })
    await createPost('author', { title: `Draft ${tag}` })

    openAdmin(browserAs('editor'), `/admin/content/post?search=${tag}`)
    const table = await screen.findByRole('table')
    await within(table).findByRole('link', { name: `Published ${tag}` })
    expect(within(table).getByRole('link', { name: `Draft ${tag}` })).toBeTruthy()
    expect(within(table).getAllByText('author').length).toBe(2)

    await userEvent.click(screen.getByRole('tab', { name: 'Draft' }))
    await waitFor(() =>
      expect(htmlOf(within(table).queryByRole('link', { name: `Published ${tag}` }))).toBeNull(),
    )
    expect(within(table).getByRole('link', { name: `Draft ${tag}` })).toBeTruthy()
  })

  test('long lists page with “Load more”', async () => {
    const tag = newId().slice(-6).toLowerCase()
    for (let index = 0; index < 22; index += 1)
      await createPost('editor', { title: `Many ${tag} ${index}` })
    openAdmin(browserAs('editor'), `/admin/content/post?search=${tag}`)
    const table = await screen.findByRole('table')
    await waitFor(() => expect(within(table).getAllByRole('link').length).toBe(20))
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(within(table).getAllByRole('link').length).toBe(22))
    expect(htmlOf(screen.queryByRole('button', { name: 'Load more' }))).toBeNull()
  })
})

describe('writing', () => {
  test('a new post saves itself as a draft, taking its address from the title, then publishes', async () => {
    const view = await openEditor('author', '/admin/content/post/edit')
    const title = `Autosaved ${newId().slice(-6)}`
    await setTitle(title)
    await setContent('First paragraph')

    // Autosave creates the post and puts its id in the address, without remounting the editor.
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 8000 })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    const draft = await getPost(id)
    expect(draft.status).toBe('draft')
    expect(draft.title).toBe(title)
    expect(draft.slug).toBe(title.toLowerCase().replace(/\s+/g, '-'))
    expect(textOf(draft)).toBe('First paragraph')
    expect(titleBox().value).toBe(title)

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await screen.findByText('Published', { selector: '.badge' })
    const published = await getPost(id)
    expect(published.status).toBe('published')
    expect(published.publishedAt).not.toBeNull()
  }, 20_000)

  test('the first save keeps the same editor, even when the address is slow to show the new id', async () => {
    const view = await openEditor('author', '/admin/content/post/edit')
    // Hold back the address change, so React renders with the post created but no id in the URL.
    const replace = view.history.replace.bind(view.history)
    view.history.replace = ((...args: Parameters<typeof replace>) => {
      setTimeout(() => replace(...args), 1500)
    }) as typeof replace
    const title = `Slow address ${newId().slice(-6)}`
    await setTitle(title)
    await setContent('Before the save')
    const editorElement = document.querySelector('.ProseMirror')
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    // Still the same editor, not a fresh one that loaded the post again.
    expect(document.querySelector('.ProseMirror')).toBe(editorElement)
    expect(titleBox().value).toBe(title)
  }, 20_000)

  test('a published post waits for “Update”, so visitors never see half an edit', async () => {
    const post = await createPost('author', {
      title: 'Live',
      status: 'published',
      publishedAt: LONG_AGO,
    })
    await openEditor('author', `/admin/content/post/edit?id=${post.id}`)
    await setTitle('Live, edited')
    await screen.findByText('Unsaved changes')
    await new Promise((resolve) => setTimeout(resolve, 4000))
    expect((await getPost(post.id)).title).toBe('Live')

    await userEvent.click(screen.getByRole('button', { name: 'Update' }))
    await screen.findByText('All changes saved')
    expect((await getPost(post.id)).title).toBe('Live, edited')
  }, 20_000)

  test('a contributor submits for review instead of publishing', async () => {
    await openEditor('contributor', '/admin/content/post/edit')
    expect(htmlOf(screen.queryByRole('button', { name: 'Publish' }))).toBeNull()
    await setTitle('For review')
    await userEvent.click(screen.getByRole('button', { name: 'Submit for review' }))
    await screen.findByText('Pending review', { selector: '.badge' })
    const { items } = await api<{ items: ServerPost[] }>(
      'GET',
      // Ordered by update: undated posts aren't in the default, date-ordered list.
      '/api/posts?status=pending&order=updated&search=For%20review',
      'editor',
    )
    expect(items.map((item) => item.authorId)).toContain(ids.contributor)
  })

  test('someone else’s post opens read-only for an author', async () => {
    const post = await createPost('editor', {
      title: 'Not yours',
      status: 'published',
      publishedAt: LONG_AGO,
    })
    await openEditor('author', `/admin/content/post/edit?id=${post.id}`)
    expect(screen.getByText('You can read this post but not change it.')).toBeTruthy()
    expect(titleBox().disabled).toBe(true)
    expect(htmlOf(screen.queryByRole('toolbar', { name: 'Formatting' }))).toBeNull()
  })

  test('an address already in use is reported on the field', async () => {
    const taken = await createPost('editor', { slug: `taken-${newId().slice(-6).toLowerCase()}` })
    const post = await createPost('editor')
    await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    const slug = screen.getByLabelText('Slug')
    await userEvent.clear(slug)
    await userEvent.type(slug, taken.slug)
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect((await screen.findAllByText(/already uses this address/)).length).toBeGreaterThan(0)
  })
})

describe('addresses on the site', () => {
  test('a draft says where it will be, and once published links to itself', async () => {
    const slug = `visit-${newId().slice(-6).toLowerCase()}`
    const page = await createPost('super_admin', { type: 'page', slug, title: 'Visit' })
    await openEditor('super_admin', `/admin/content/page/edit?id=${page.id}`)
    await screen.findByText(`/${slug}`, { selector: '.font-mono' })
    expect(htmlOf(screen.queryByRole('link', { name: 'View page on the site' }))).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    const link = await screen.findByRole('link', { name: 'View page on the site' })
    expect(link.getAttribute('href')).toBe(`/${slug}`)
    expect(link.getAttribute('target')).toBe('_blank')
  }, 20_000)

  test('the list links published posts to the site, and only those', async () => {
    const title = `Listed ${newId().slice(-6)}`
    const live = await createPost('super_admin', {
      title: `${title} live`,
      status: 'published',
      publishedAt: LONG_AGO,
    })
    // Scheduled posts have an address already, but nothing is there yet.
    await createPost('super_admin', {
      title: `${title} scheduled`,
      status: 'scheduled',
      publishedAt: new Date(Date.now() + 86_400_000).toISOString(),
    })
    openAdmin(browserAs('super_admin'), `/admin/content/post?search=${encodeURIComponent(title)}`)
    const link = await screen.findByRole('link', { name: `View “${title} live” on the site` })
    const { path } = await api<{ path: string }>('GET', `/api/posts/${live.id}`, 'super_admin')
    expect(path).toMatch(/^\/2020\/01\//)
    expect(link.getAttribute('href')).toBe(path)
    await screen.findByText(`${title} scheduled`)
    expect(
      htmlOf(screen.queryByRole('link', { name: `View “${title} scheduled” on the site` })),
    ).toBeNull()
  }, 20_000)
})

describe('conflicts', () => {
  test('“Keep mine” saves over a change made elsewhere, which stays in the history', async () => {
    const post = await createPost('editor', { title: 'Original' })
    await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    await api('PATCH', `/api/posts/${post.id}`, 'super_admin', {
      version: post.version,
      title: 'Theirs',
    })

    await setTitle('Mine')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText(/Someone else saved this post/)
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }))
    await waitFor(async () => expect((await getPost(post.id)).title).toBe('Mine'))
    expect((await getPost(post.id)).version).toBe(post.version + 2)
  })

  test('“Load their version” replaces the unsaved changes with theirs', async () => {
    const post = await createPost('editor', { title: 'Original' })
    await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    await api('PATCH', `/api/posts/${post.id}`, 'super_admin', {
      version: post.version,
      title: 'Theirs',
    })

    await setTitle('Mine')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Load their version' }))
    await waitFor(() => expect(titleBox().value).toBe('Theirs'))
    expect(htmlOf(screen.queryByText(/Someone else saved this post/))).toBeNull()
  })
})

describe('history, terms and the rest of the sidebar', () => {
  test('an earlier version can be viewed and restored', async () => {
    const post = await createPost('editor', {
      title: 'Version one',
      contentAst: doc('First words'),
    })
    await api('PATCH', `/api/posts/${post.id}`, 'editor', {
      version: 1,
      title: 'Version two',
      contentAst: doc('Second words'),
    })
    await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    const history = screen.getByRole('region', { name: 'History' })
    await userEvent.click(await within(history).findByRole('button', { name: 'View' }))
    await screen.findByRole('heading', { name: 'Version one' })
    await userEvent.click(screen.getByRole('button', { name: 'Restore this version' }))
    await waitFor(() => expect(titleBox().value).toBe('Version one'))
    const restored = await getPost(post.id)
    expect(restored.version).toBe(3)
    expect(textOf(restored)).toBe('First words')
  })

  test('categories are ticked and tags created as you go', async () => {
    const category = await api<{ id: string }>('POST', '/api/taxonomies/category/terms', 'editor', {
      name: `Travel ${newId().slice(-4)}`,
    })
    const post = await createPost('editor', { title: 'Tagged' })
    await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)

    const categories = screen.getByRole('region', { name: 'Categories' })
    const box = await within(categories).findByRole('checkbox', { name: /Travel/ })
    await userEvent.click(box)
    await waitFor(async () => {
      const { items } = await api<{ items: { id: string }[] }>(
        'GET',
        `/api/posts/${post.id}/terms`,
        'editor',
      )
      expect(items.map((item) => item.id)).toContain(category.id)
    })

    const tags = screen.getByRole('region', { name: 'Tags' })
    const tagName = `ferry-${newId().slice(-4).toLowerCase()}`
    await userEvent.type(within(tags).getByLabelText('Add to Tags'), tagName)
    await userEvent.click(within(tags).getByRole('button', { name: 'Add' }))
    await within(tags).findByText(tagName)
    const { items } = await api<{ items: { name: string; taxonomy: string }[] }>(
      'GET',
      `/api/posts/${post.id}/terms`,
      'editor',
    )
    expect(items.map((item) => `${item.taxonomy}:${item.name}`).sort()).toEqual(
      [
        `category:${items.find((item) => item.taxonomy === 'category')?.name}`,
        `tag:${tagName}`,
      ].sort(),
    )

    // Removing the tag keeps the category: every taxonomy's terms are sent together.
    await userEvent.click(within(tags).getByRole('button', { name: `Remove ${tagName}` }))
    await waitFor(async () => {
      const after = await api<{ items: { id: string }[] }>(
        'GET',
        `/api/posts/${post.id}/terms`,
        'editor',
      )
      expect(after.items.map((item) => item.id)).toEqual([category.id])
    })
  })

  test('a page can be placed under another page, found by searching', async () => {
    const parentTitle = `Parent ${newId().slice(-6)}`
    const parent = await createPost('editor', { type: 'page', title: parentTitle })
    const page = await createPost('editor', { type: 'page', title: 'Child' })
    await openEditor('editor', `/admin/content/page/edit?id=${page.id}`)
    const panel = screen.getByRole('region', { name: 'Parent page' })
    await userEvent.type(within(panel).getByLabelText('Find a parent page'), parentTitle)
    await userEvent.click(await within(panel).findByRole('button', { name: parentTitle }))
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(async () => expect((await getPost(page.id)).parentId).toBe(parent.id))
  })

  test('an editor can hand a post to another author', async () => {
    const post = await createPost('editor', { title: 'Hand over' })
    await openEditor('super_admin', `/admin/content/post/edit?id=${post.id}`)
    const panel = screen.getByRole('region', { name: 'Author' })
    await userEvent.type(within(panel).getByLabelText('Give this post to'), 'author-')
    await userEvent.click(await within(panel).findByRole('button', { name: /author@|author-/ }))
    await waitFor(async () => expect((await getPost(post.id)).authorId).toBe(ids.author))
  })
})

describe('leaving and deleting', () => {
  test('leaving with unsaved changes asks first', async () => {
    const post = await createPost('editor', {
      title: 'Careful',
      status: 'published',
      publishedAt: LONG_AGO,
    })
    const view = await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    await setTitle('Careful, edited')
    await userEvent.click(screen.getByRole('link', { name: /All posts/ }))
    await screen.findByRole('heading', { name: 'Leave without saving?' })
    await userEvent.click(screen.getByRole('button', { name: 'Stay' }))
    expect(view.history.location.pathname).toBe('/admin/content/post/edit')
    expect(titleBox().value).toBe('Careful, edited')

    await userEvent.click(screen.getByRole('link', { name: /All posts/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/post'))
    expect((await getPost(post.id)).title).toBe('Careful')
  })

  test('deleting asks for confirmation, then removes the post', async () => {
    const post = await createPost('editor', { title: 'Doomed' })
    const view = await openEditor('editor', `/admin/content/post/edit?id=${post.id}`)
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/post'))
    const response = await server.request(`/api/posts/${post.id}`, {
      headers: { cookie: cookies.editor },
    })
    expect(response.status).toBe(404)
  })
})
