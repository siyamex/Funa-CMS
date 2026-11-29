import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { newId, type Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  for (const role of ['editor', 'author'] as const)
    cookies[role] = (await server.userWithRole(role)).cookie
})
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

const api = async <T,>(
  method: string,
  path: string,
  role: Role | null,
  body?: unknown,
): Promise<T> => {
  const response = await server.request(path, {
    method,
    headers: {
      ...(role ? { cookie: cookies[role] } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return (response.status === 204 ? undefined : await response.json()) as T
}

const publish = (title: string) =>
  api<{ id: string }>('POST', '/api/posts', 'editor', {
    type: 'post',
    slug: newId().toLowerCase(),
    title,
    contentAst: { type: 'doc', content: [] },
    status: 'published',
    publishedAt: '2020-01-01T00:00:00Z',
  })

const comment = (postId: string, content: string) =>
  api<{ id: string }>('POST', '/api/comments', null, {
    postId,
    content,
    authorName: 'Guest Reader',
    authorEmail: 'reader@example.com',
  })

const statusOf = async (postId: string, id: string) => {
  for (const status of ['pending', 'approved', 'spam', 'trash']) {
    const { items } = await api<{ items: { id: string; content: string }[] }>(
      'GET',
      `/api/comments?status=${status}&post=${postId}&limit=100`,
      'editor',
    )
    const found = items.find((item) => item.id === id)
    if (found) return { status, content: found.content }
  }
  return null
}

describe('the comment queue', () => {
  test('shows who wrote what, where, with counts and a badge in the menu', async () => {
    const title = `Discussed ${newId().slice(-6)}`
    const post = await publish(title)
    await comment(post.id, 'First thoughts')
    openAdmin(browserAs('editor'), `/admin/comments?post=${post.id}`)
    const list = await screen.findByRole('list', { name: 'Comments' })
    const card = within(list).getByRole('article', { name: 'Comment by Guest Reader' })
    expect(within(card).getByText('First thoughts')).toBeTruthy()
    expect(within(card).getByText('reader@example.com')).toBeTruthy()
    expect(within(card).getByRole('link', { name: title })).toBeTruthy()
    await screen.findByRole('tab', { name: 'Pending (1)' })
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByText(/waiting/)).toBeTruthy()
  })

  test('approving, spamming, restoring and deleting move comments between tabs', async () => {
    const post = await publish('Moderated')
    const kept = await comment(post.id, `Keep ${newId()}`)
    const junk = await comment(post.id, `Junk ${newId()}`)
    openAdmin(browserAs('editor'), `/admin/comments?post=${post.id}`)
    const list = await screen.findByRole('list', { name: 'Comments' })

    const card = (id: string) =>
      within(list)
        .getAllByRole('article')
        .find((article) =>
          article.textContent?.includes(id === kept.id ? 'Keep' : 'Junk'),
        ) as HTMLElement
    await userEvent.click(within(card(kept.id)).getByRole('button', { name: 'Approve' }))
    await waitFor(async () => expect((await statusOf(post.id, kept.id))?.status).toBe('approved'))
    await screen.findByRole('tab', { name: 'Approved (1)' })

    await userEvent.click(within(card(junk.id)).getByRole('button', { name: 'Spam' }))
    await waitFor(async () => expect((await statusOf(post.id, junk.id))?.status).toBe('spam'))

    await userEvent.click(screen.getByRole('tab', { name: /Spam/ }))
    const spamList = await screen.findByRole('list', { name: 'Comments' })
    await userEvent.click(within(spamList).getByRole('button', { name: 'Not spam' }))
    await waitFor(async () => expect((await statusOf(post.id, junk.id))?.status).toBe('pending'))

    await userEvent.click(screen.getByRole('tab', { name: /Pending/ }))
    const pending = await screen.findByRole('list', { name: 'Comments' })
    await userEvent.click(within(pending).getByRole('button', { name: 'Trash' }))
    await waitFor(async () => expect((await statusOf(post.id, junk.id))?.status).toBe('trash'))
    await userEvent.click(screen.getByRole('tab', { name: /Trash/ }))
    const trash = await screen.findByRole('list', { name: 'Comments' })
    await userEvent.click(within(trash).getByRole('button', { name: 'Delete permanently' }))
    await waitFor(async () => expect(await statusOf(post.id, junk.id)).toBeNull())
  })

  test('several comments can be handled at once', async () => {
    const post = await publish('Busy')
    const ids = [] as string[]
    for (let index = 0; index < 3; index += 1)
      ids.push((await comment(post.id, `Bulk ${index} ${newId()}`)).id)
    openAdmin(browserAs('editor'), `/admin/comments?post=${post.id}`)
    await screen.findByRole('list', { name: 'Comments' })
    await userEvent.click(screen.getByLabelText('Select all'))
    await userEvent.click(screen.getByRole('button', { name: 'Spam selected' }))
    await waitFor(async () => {
      const statuses = await Promise.all(ids.map((id) => statusOf(post.id, id)))
      expect(statuses.map((entry) => entry?.status)).toEqual(['spam', 'spam', 'spam'])
    })
    await screen.findByText('No pending comments.')
  })

  test('a comment can be edited, and an approved one answered', async () => {
    const post = await publish('Replied')
    const asked = await comment(post.id, 'Is there a sequel?')
    await api('PATCH', `/api/comments/${asked.id}`, 'editor', { status: 'approved' })
    openAdmin(browserAs('editor'), `/admin/comments?status=approved&post=${post.id}`)
    const list = await screen.findByRole('list', { name: 'Comments' })

    await userEvent.click(within(list).getByRole('button', { name: 'Edit' }))
    const box = within(list).getByLabelText('Edit comment')
    await userEvent.clear(box)
    await userEvent.type(box, 'Is there a sequel planned?')
    await userEvent.click(within(list).getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect((await statusOf(post.id, asked.id))?.content).toBe('Is there a sequel planned?'),
    )

    await userEvent.click(await within(list).findByRole('button', { name: 'Reply' }))
    await userEvent.type(within(list).getByLabelText(/Reply to/), 'Yes, next spring.')
    await userEvent.click(within(list).getByRole('button', { name: 'Post reply' }))
    await within(list).findByText('Reply posted.')
    const { items } = await api<{ items: { parentId: string | null; content: string }[] }>(
      'GET',
      `/api/comments?status=approved&post=${post.id}`,
      'editor',
    )
    expect(items.find((item) => item.parentId === asked.id)?.content).toBe('Yes, next spring.')
  })

  test('the post editor shows the post’s counts and leads to its comments', async () => {
    const post = await publish('From the editor')
    await comment(post.id, 'Waiting here')
    const view = openAdmin(browserAs('editor'), `/admin/content/post/edit?id=${post.id}`)
    // The editor's code loads on first use, which can take more than the default wait.
    const panel = await screen.findByRole('region', { name: 'Comments' }, { timeout: 8000 })
    await within(panel).findByText('0 approved, 1 waiting')
    await userEvent.click(within(panel).getByRole('link', { name: /Moderate/ }))
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/comments'))
    expect(view.history.location.search).toContain(post.id)
    await screen.findByText('Waiting here')
  })

  test('authors don’t moderate', async () => {
    const view = openAdmin(browserAs('author'))
    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    await within(nav).findByRole('link', { name: 'Posts' })
    expect(htmlOf(within(nav).queryByRole('link', { name: /Comments/ }))).toBeNull()
    expect(htmlOf(within(nav).queryByRole('link', { name: /Categories/ }))).toBeNull()
    await view.history.push('/admin/comments')
    await screen.findByText('Your role doesn’t include moderating comments.')
    await view.history.push('/admin/taxonomies')
    await screen.findByText('Your role doesn’t include managing categories and tags.')
  })
})

describe('categories and tags', () => {
  test('taxonomies are created and edited, and required ones can’t be deleted', async () => {
    const slug = `genre-${newId().slice(-6).toLowerCase()}`
    openAdmin(browserAs('editor'), '/admin/taxonomies')
    const table = await screen.findByRole('table')
    await within(table).findByRole('link', { name: 'Categories' })
    expect(htmlOf(within(table).queryByRole('button', { name: 'Delete Categories' }))).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'New taxonomy' }))
    let dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Genre')
    await userEvent.type(within(dialog).getByLabelText('Slug'), 'Not valid!')
    expect(within(dialog).getByText(/Use lowercase letters/)).toBeTruthy()
    await userEvent.clear(within(dialog).getByLabelText('Slug'))
    await userEvent.type(within(dialog).getByLabelText('Slug'), slug)
    await userEvent.click(within(dialog).getByLabelText('Nested, like categories'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    await within(table).findByRole('link', { name: 'Genre' })

    await userEvent.click(within(table).getByRole('button', { name: 'Edit Genre' }))
    dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Genres')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await within(table).findByRole('link', { name: 'Genres' })

    await userEvent.click(within(table).getByRole('button', { name: 'Delete Genres' }))
    dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))
    await waitFor(() =>
      expect(htmlOf(within(table).queryByRole('link', { name: 'Genres' }))).toBeNull(),
    )
  })

  test('nested terms build a tree, can’t be moved under themselves, and children move up on delete', async () => {
    const tag = newId().slice(-4)
    openAdmin(browserAs('editor'), '/admin/taxonomies/category')
    await screen.findByRole('heading', { name: 'Categories' })

    const add = async (name: string, parent?: string) => {
      await userEvent.click(screen.getByRole('button', { name: 'Add category' }))
      const dialog = await screen.findByRole('dialog')
      await userEvent.type(within(dialog).getByLabelText('Name'), name)
      if (parent) {
        const select = within(dialog).getByLabelText('Parent')
        const option = [...(select as unknown as HTMLSelectElement).options].find((item) =>
          item.textContent?.endsWith(parent),
        )
        await userEvent.selectOptions(select, option?.value ?? '')
      }
      await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
      await waitFor(() => expect(htmlOf(screen.queryByRole('dialog'))).toBeNull())
    }
    await add(`World ${tag}`)
    await add(`Europe ${tag}`, `World ${tag}`)
    await add(`France ${tag}`, `Europe ${tag}`)

    const list = await screen.findByRole('list', { name: 'Categories' })
    await within(list).findByText(`France ${tag}`)
    const order = within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '')
      .filter((text) => text.includes(tag))
    expect(order.map((text) => text.split(' ')[0])).toEqual(['World', 'Europe', 'France'])

    // World can't go under itself or anything inside it.
    await userEvent.click(within(list).getByRole('button', { name: `Edit World ${tag}` }))
    let dialog = await screen.findByRole('dialog')
    const choices = [
      ...(within(dialog).getByLabelText('Parent') as unknown as HTMLSelectElement).options,
    ].map((option) => option.textContent ?? '')
    expect(choices.filter((text) => text.includes(tag))).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await userEvent.click(within(list).getByRole('button', { name: `Delete Europe ${tag}` }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(new RegExp(`moves up to World ${tag}`))).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(htmlOf(within(list).queryByText(`Europe ${tag}`))).toBeNull())

    const { items } = await api<{ items: { id: string; name: string; parentId: string | null }[] }>(
      'GET',
      '/api/taxonomies/category/terms?limit=100',
      null,
    )
    const world = items.find((item) => item.name === `World ${tag}`)
    expect(items.find((item) => item.name === `France ${tag}`)?.parentId).toBe(
      world?.id ?? 'missing',
    )
  })
})
