import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { AstDoc, Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, openAdmin } from './browser'

/**
 * Ready-made sections, page templates, and sections saved to use again, as copies or kept in sync,
 * through the admin as people use it, saving to a real server.
 */

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
})
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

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
  return (await response.json()) as T
}

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const library = (name: string) => userEvent.click(screen.getByRole('tab', { name }))
const outlineLabels = () =>
  within(outline())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '')
const topLevel = () => outlineLabels().filter((label) => /^(Section|Saved section)/.test(label))

async function newPage(title: string) {
  const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
  await userEvent.type(await screen.findByLabelText('Title'), title)
  await userEvent.click(screen.getByRole('button', { name: 'Design' }))
  await within(outline()).findByRole('button', { name: /^Heading 2: A new section/ })
  return view
}

async function save(view: ReturnType<typeof openAdmin>) {
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
  return new URLSearchParams(view.history.location.search).get('id') ?? ''
}

const postOf = (id: string) =>
  api<{ contentAst: AstDoc; contentHtml: string; version: number }>('GET', `/api/posts/${id}`)

describe('the section library', () => {
  test('a ready-made section is added after what’s picked, and saved', async () => {
    const view = await newPage('With prices')
    await library('Sections')
    const sections = screen.getByRole('region', { name: 'Ready-made sections' })
    await userEvent.click(within(sections).getByRole('button', { name: /^Pricing/ }))
    await within(outline()).findByRole('button', { name: 'Heading 2: Simple prices' })
    expect(topLevel()).toHaveLength(2)
    const id = await save(view)
    await waitFor(async () => expect((await postOf(id)).contentHtml).toContain('Choose Plus'))
  }, 30_000)

  test('a template takes the page’s place, and Undo brings the page back', async () => {
    await newPage('From a template')
    await userEvent.click(screen.getByRole('button', { name: 'Templates' }))
    const dialog = await screen.findByRole('dialog', { name: 'Start from a template' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use landing page' }))
    await within(outline()).findByRole('button', { name: /^Heading 1: Say what you do/ })
    expect(topLevel()).toHaveLength(4)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await within(outline()).findByRole('button', { name: /^Heading 2: A new section/ })
    expect(topLevel()).toHaveLength(1)
  }, 30_000)
})

describe('saved sections', () => {
  test('kept in sync: saved from a page, shown as saved, changed in one place, made a copy again', async () => {
    const view = await newPage('Visit us')
    await userEvent.click(within(outline()).getByRole('button', { name: /^Section/ }))
    await userEvent.click(within(settings()).getByRole('button', { name: 'Save as a section…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save this section' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Opening hours')
    await userEvent.click(within(dialog).getByRole('checkbox'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    // The page now holds the saved section itself, drawn as it's saved.
    await within(outline()).findByRole('button', { name: 'Saved section' })
    await screen.findByText('Opening hours · kept in sync')
    await library('Saved')
    const list = screen.getByRole('region', { name: 'Saved sections' })
    await within(list).findByText('Kept in sync')
    const id = await save(view)
    const page = await postOf(id)
    const ref = page.contentAst.content[0]?.attrs?.['ref'] as string
    expect(page.contentAst.content).toEqual([{ type: 'savedSection', attrs: { ref } }])
    expect(page.contentHtml).toContain('A new section')

    // Changed where it's saved, the page shows the change.
    const saved = await api<{ version: number; contentAst: AstDoc }>('GET', `/api/posts/${ref}`)
    await api('PATCH', `/api/posts/${ref}`, {
      version: saved.version,
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'section',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nine to five' }] }],
          },
        ],
      },
    })
    expect((await postOf(id)).contentHtml).toContain('Nine to five')

    // Made this page's own copy, it no longer follows.
    await userEvent.click(within(outline()).getByRole('button', { name: 'Saved section' }))
    await userEvent.click(
      within(settings()).getByRole('button', { name: 'Make it this page’s own copy' }),
    )
    await within(outline()).findByRole('button', { name: 'Text: Nine to five' })
    expect(
      htmlOfNone(() => within(outline()).queryByRole('button', { name: 'Saved section' })),
    ).toBe(true)
  }, 30_000)

  test('one that isn’t published says the site doesn’t show it', async () => {
    const draft = await api<{ id: string }>('POST', '/api/posts', {
      type: 'pattern',
      slug: 'not-yet-shown',
      title: 'Not yet shown',
      meta: { synced: true },
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'section',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Coming soon' }] }],
          },
        ],
      },
    })
    const page = await api<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'shows-a-draft-section',
      title: 'Shows a draft section',
      meta: {},
      contentAst: { type: 'doc', content: [{ type: 'savedSection', attrs: { ref: draft.id } }] },
    })
    // Not on the site's page, which draws only published saved sections.
    expect((await postOf(page.id)).contentHtml).not.toContain('Coming soon')
    openAdmin(browserAs('super_admin'), `/admin/content/page/edit?id=${page.id}`)
    await screen.findByDisplayValue('Shows a draft section')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    // The builder still shows what it holds, and says why the site doesn't.
    await screen.findByText(
      'Not yet shown · kept in sync · not published, so the site doesn’t show it',
    )
    expect(document.querySelector('.builder-saved')?.textContent).toContain('Coming soon')
  }, 30_000)

  test('a saved section added as a copy, and none kept in sync inside a saved section', async () => {
    await api('POST', '/api/posts', {
      type: 'pattern',
      slug: 'a-copy-each-time',
      title: 'A copy each time',
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'section',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Copied words' }] }],
          },
        ],
      },
      meta: { synced: false },
    })
    const synced = await api<{ id: string }>('POST', '/api/posts', {
      type: 'pattern',
      slug: 'in-sync',
      title: 'In sync',
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'section',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Synced words' }] }],
          },
        ],
      },
      meta: { synced: true },
    })
    await newPage('Copies')
    await library('Saved')
    const list = screen.getByRole('region', { name: 'Saved sections' })
    await userEvent.click(await within(list).findByRole('button', { name: /^A copy each time/ }))
    await within(outline()).findByRole('button', { name: 'Text: Copied words' })
    cleanup()

    // Inside a saved section, even one meant to be kept in sync comes as a copy.
    openAdmin(browserAs('super_admin'), `/admin/content/pattern/edit?id=${synced.id}`)
    await screen.findByRole('navigation', { name: 'Page outline' }, { timeout: 5000 })
    expect(htmlOfNone(() => screen.queryByRole('heading', { name: 'Address' }))).toBe(true)
    await library('Saved')
    const inside = screen.getByRole('region', { name: 'Saved sections' })
    const item = await within(inside).findByRole('button', { name: /^In sync/ })
    expect(item.textContent).toContain('Added as a copy')
  }, 30_000)
})

/** True when the query finds nothing, without handing an element to `expect`. */
function htmlOfNone(query: () => HTMLElement | null): boolean {
  return query() === null
}
