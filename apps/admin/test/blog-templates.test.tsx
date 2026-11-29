import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SitePage } from '../../server/src/services/site'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { CLIPBOARD_KEY } from '../src/builder/clipboard'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * The blog's own templates, built from Appearance in the page builder, shown there with a real post or
 * list of the site's, and put in use.
 */

afterEach(() => {
  cleanup()
  localStorage.removeItem(CLIPBOARD_KEY)
})

let server: TestServer
const cookies = {} as Record<Role, string>

const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const response = await server.request(path, {
    method,
    headers: {
      cookie: cookies.super_admin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return (response.status === 204 ? undefined : await response.json()) as T
}

const text = (value: string) => ({ type: 'text', text: value })
let latestPath = ''

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  await api('POST', '/api/posts', {
    type: 'post',
    slug: 'older',
    title: 'An older post',
    contentAst: { type: 'doc', content: [{ type: 'paragraph', content: [text('Older words')] }] },
    status: 'published',
    publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
    meta: {},
  })
  const latest = await api<{ path: string }>('POST', '/api/posts', {
    type: 'post',
    slug: 'newest',
    title: 'The newest post',
    contentAst: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Getting started')] },
        { type: 'paragraph', content: [text('First words')] },
        { type: 'heading', attrs: { level: 2 }, content: [text('Going further')] },
      ],
    },
    status: 'published',
    publishedAt: new Date(Date.now() - 60_000).toISOString(),
    meta: {},
  })
  latestPath = latest.path
})
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const elements = () => screen.getByRole('region', { name: 'Elements' })
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement
const sitePage = async (path: string) =>
  (await (
    await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
  ).json()) as SitePage

describe('the blog’s templates', () => {
  test('a post page is built with the latest post in view, and every post is shown in it', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/settings?tab=appearance')
    const parts = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await userEvent.click(
      await within(parts).findByRole('button', { name: 'Build your own post page' }),
    )
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/part/edit'))
    await screen.findByRole('navigation', { name: 'Page outline' }, { timeout: 5000 })

    // The starting layout, drawn with the site's newest post.
    await waitFor(
      () => expect(canvas().querySelector('.of-post-title')?.textContent).toBe('The newest post'),
      { timeout: 5000 },
    )
    expect(canvas().querySelector('.of-post-content')?.textContent).toContain('First words')
    expect(within(outline()).getByRole('button', { name: 'Related posts' })).toBeTruthy()
    await waitFor(() =>
      expect(canvas().querySelector('.of-posts')?.textContent).toContain('An older post'),
    )

    // The post's own elements are offered, and a table of contents lists its headings.
    await userEvent.click(within(outline()).getByRole('button', { name: 'Post title' }))
    await userEvent.click(within(elements()).getByRole('button', { name: /^Table of contents/ }))
    await waitFor(() =>
      expect(
        [...canvas().querySelectorAll('.of-toc a')].map((link) => link.getAttribute('href')),
      ).toEqual(['#getting-started', '#going-further']),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    cleanup()

    openAdmin(browserAs('super_admin'), '/admin/settings?tab=appearance')
    const again = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await userEvent.click(await within(again).findByRole('button', { name: 'Use this post page' }))
    await waitFor(async () => {
      const route = (await sitePage(latestPath)).route as {
        post: { templated: boolean; contentHtml: string }
      }
      expect(route.post.templated).toBe(true)
      expect(route.post.contentHtml).toContain('<a href="#getting-started">Getting started</a>')
    })
  }, 30_000)

  test('a list page is built with the latest posts in view, and lists use it', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/settings?tab=appearance')
    const parts = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await userEvent.click(
      await within(parts).findByRole('button', { name: 'Build your own list page' }),
    )
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/part/edit'))
    await screen.findByRole('navigation', { name: 'Page outline' }, { timeout: 5000 })
    await waitFor(
      () =>
        expect(canvas().querySelector('.of-archive-title h1')?.textContent).toBe('Latest posts'),
      { timeout: 5000 },
    )
    expect(canvas().querySelectorAll('.of-post-card')).toHaveLength(2)
    expect(within(elements()).getByRole('button', { name: /^Page links/ })).toBeTruthy()
    // The post's own elements aren't offered for a list.
    expect(
      htmlOf(within(elements()).queryByRole('button', { name: /^Table of contents/ })),
    ).toBeNull()
    cleanup()

    openAdmin(browserAs('super_admin'), '/admin/settings?tab=appearance')
    const again = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await userEvent.click(await within(again).findByRole('button', { name: 'Use this list page' }))
    await waitFor(async () => expect((await sitePage('/')).parts.main).toContain('The newest post'))
  }, 30_000)

  test('a page offers none of it, and leaves it out of anything pasted in', async () => {
    openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'Plain page')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })
    expect(htmlOf(within(elements()).queryByRole('button', { name: /^Related posts/ }))).toBeNull()
    // A search box works on any page.
    expect(within(elements()).getByRole('button', { name: /^Search box/ })).toBeTruthy()

    localStorage.setItem(
      CLIPBOARD_KEY,
      JSON.stringify({
        version: 1,
        nodes: [
          {
            type: 'section',
            content: [
              { type: 'postTitle', attrs: { level: 1 } },
              { type: 'postList', attrs: { source: 'recent' } },
              { type: 'searchForm', attrs: {} },
            ],
          },
        ],
      }),
    )
    window.dispatchEvent(new StorageEvent('storage', { key: CLIPBOARD_KEY }))
    await userEvent.click(within(outline()).getByRole('button', { name: /^Heading 2/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Paste' }))
    await within(outline()).findByRole('button', { name: 'Search box' })
    expect(htmlOf(within(outline()).queryByRole('button', { name: 'Post title' }))).toBeNull()
    expect(htmlOf(within(outline()).queryByRole('button', { name: 'Recent posts' }))).toBeNull()
  }, 30_000)
})
