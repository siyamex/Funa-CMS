import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { defaultThemeLayout, type Role, STYLE_PREVIEW_PARAM, THEMES_PATH } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { verifyStylePreview } from '../../server/src/services/previews'
import type { SitePage } from '../../server/src/services/site'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { CLIPBOARD_KEY } from '../src/builder/clipboard'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * The whole site from the admin: its own header and footer, built in the page builder and put in use
 * under Theme; the live preview of a look before it's saved; a page as the home page; and private
 * links to drafts.
 */

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

const palette = (background: string, accent: string) => ({
  background,
  text: '#111111',
  muted: '#666666',
  surface: '#eeeeee',
  border: '#dddddd',
  accent,
  onAccent: '#ffffff',
  contrast: '#111111',
  onContrast: '#ffffff',
})

/** Stands in for the website, which lists its installed themes. */
const site = {
  render: async (request: Request) => {
    if (new URL(request.url).pathname !== THEMES_PATH) {
      return new Response('Not found', { status: 404 })
    }
    return Response.json({
      themes: [
        {
          slug: 'default',
          name: 'Default',
          version: '1.0.0',
          description: null,
          menus: { primary: 'Main menu', footer: 'Footer' },
          style: null,
        },
        {
          slug: 'quiet',
          name: 'Quiet',
          version: '1.0.0',
          description: null,
          menus: {},
          style: {
            palettes: [
              { id: 'day', label: 'Day', colors: palette('#ffffff', '#225588'), dark: null },
              { id: 'dusk', label: 'Dusk', colors: palette('#101018', '#ffaa33'), dark: null },
            ],
            fonts: [{ id: 'sans', label: 'Sans', heading: 'sans-serif', body: 'sans-serif' }],
          },
        },
      ],
    })
  },
}

beforeAll(async () => {
  server = await startTestServer('libsql', {}, { site })
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  cookies.editor = (await server.userWithRole('editor')).cookie
  await api('PUT', '/api/settings/site.general', {
    value: {
      title: 'Field Notes',
      tagline: 'Small things',
      url: 'https://notes.example',
      locale: 'en',
      direction: 'ltr',
      timezone: 'UTC',
      postsPerPage: 10,
      discourageSearchEngines: false,
    },
  })
  await api('PUT', '/api/settings/nav.menus', {
    value: {
      primary: [
        {
          id: 'contact',
          label: 'Contact',
          target: { kind: 'url', url: '/contact' },
          openInNewTab: false,
          children: [],
        },
      ],
    },
  })
}, 60_000)
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await server.request(path, {
    method,
    headers: {
      cookie: cookies.super_admin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

const sitePage = async (path: string, query: Record<string, string> = {}) =>
  (await (
    await server.request(`/api/site/page?${new URLSearchParams({ path, ...query })}`)
  ).json()) as SitePage

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const palettePanel = () => screen.getByRole('region', { name: 'Elements' })
const pick = (name: RegExp) => userEvent.click(within(outline()).getByRole('button', { name }))
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement

describe('a header of the site’s own', () => {
  test('is built from Theme, designed with the site’s title and menus, and put in use', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/theme?tab=parts')
    const parts = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await waitFor(() => expect(within(parts).getAllByText('The theme’s own.')).toHaveLength(4))
    await userEvent.click(within(parts).getByRole('button', { name: 'Build your own header' }))

    // It opens in the page builder, starting with the site's title beside its main menu.
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/part/edit'))
    await screen.findByRole('navigation', { name: 'Page outline' }, { timeout: 5000 })
    await within(outline()).findByRole('button', { name: 'Site title' })
    expect(within(outline()).getByRole('button', { name: 'Menu: primary' })).toBeTruthy()
    await waitFor(() =>
      expect(canvas().querySelector('.of-site-title__name')?.textContent).toBe('Field Notes'),
    )
    expect(canvas().querySelector('.of-menu a')?.textContent).toBe('Contact')
    // A header isn't a page: no address, no search engine settings, and the way back is Theme, Header & footer.
    expect(screen.getByRole('link', { name: 'Header & footer' })).toBeTruthy()
    expect(htmlOf(screen.queryByRole('heading', { name: 'Address' }))).toBeNull()
    expect(htmlOf(screen.queryByRole('heading', { name: 'Search engines' }))).toBeNull()

    // The site's own elements are offered here, and work as the site's.
    await pick(/^Menu/)
    await userEvent.click(within(palettePanel()).getByRole('button', { name: /^Copyright/ }))
    await pick(/^Copyright/)
    await userEvent.type(
      within(settings()).getByLabelText('Words after it'),
      'All rights reserved.',
    )
    const year = new Date().getFullYear()
    await waitFor(() =>
      expect(canvas().querySelector('.of-copyright')?.textContent).toBe(
        `© ${year} Field Notes All rights reserved.`,
      ),
    )
    await pick(/^Menu/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'One under another' }))
    await waitFor(() => expect(canvas().querySelector('.of-menu--column')).not.toBeNull())
    await pick(/^Site title/)
    await userEvent.click(within(settings()).getByLabelText('Show the tagline under it'))
    await waitFor(() =>
      expect(canvas().querySelector('.of-site-title__tagline')?.textContent).toBe('Small things'),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), {
      timeout: 10_000,
    })
    // A draft changes nothing on the site.
    expect((await sitePage('/')).parts.header).toBeNull()
    cleanup()

    // Back under Theme, it's put in use, and taken out of use again.
    openAdmin(browserAs('super_admin'), '/admin/theme?tab=parts')
    const again = await screen.findByRole('region', { name: 'Header, footer and blog pages' })
    await within(again).findByText('Yours, as a draft: the theme’s shows until you use it.')
    await userEvent.click(within(again).getByRole('button', { name: 'Use this header' }))
    await within(again).findByText('Yours, in use on every page.')
    const header = (await sitePage('/')).parts.header ?? ''
    expect(header).toContain('<p class="of-site-title__tagline">Small things</p>')
    expect(header).toContain(`© ${year} Field Notes All rights reserved.`)
    expect(header).toContain('of-menu--column')

    await userEvent.click(within(again).getByRole('button', { name: 'Use the theme’s instead' }))
    await within(again).findByText('Yours, as a draft: the theme’s shows until you use it.')
    expect((await sitePage('/')).parts.header).toBeNull()
  })

  test('headers and footers aren’t listed with the content, and pages don’t offer their elements', async () => {
    openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'A page')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })
    expect(htmlOf(within(palettePanel()).queryByRole('button', { name: /^Site title/ }))).toBeNull()
    expect(htmlOf(within(palettePanel()).queryByRole('button', { name: /^Copyright/ }))).toBeNull()
    // Copied from a header, the site's elements are left behind when pasted into a page.
    localStorage.setItem(
      CLIPBOARD_KEY,
      JSON.stringify({
        version: 1,
        nodes: [
          {
            type: 'section',
            content: [
              { type: 'siteTitle', attrs: { tagline: false } },
              { type: 'paragraph', content: [{ type: 'text', text: 'Pasted words' }] },
            ],
          },
          { type: 'copyright', attrs: { text: '' } },
        ],
      }),
    )
    window.dispatchEvent(new StorageEvent('storage', { key: CLIPBOARD_KEY }))
    await pick(/^Heading 2/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Paste' }))
    await within(outline()).findByRole('button', { name: 'Text: Pasted words' })
    expect(htmlOf(within(outline()).queryByRole('button', { name: /^Site title/ }))).toBeNull()
    expect(htmlOf(within(outline()).queryByRole('button', { name: /^Copyright/ }))).toBeNull()
    localStorage.removeItem(CLIPBOARD_KEY)

    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByRole('link', { name: 'Pages' })).toBeTruthy()
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Site parts' }))).toBeNull()
  })
})

describe('the live preview under Theme', () => {
  const tokenOf = (frame: HTMLIFrameElement) =>
    new URL(frame.getAttribute('src') ?? '', 'http://localhost').searchParams.get(
      STYLE_PREVIEW_PARAM,
    ) ?? ''

  test('shows the website in the look being chosen, before it’s saved', async () => {
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?panel=theme')
    const frame = (await screen.findByTitle('Preview of the website')) as HTMLIFrameElement
    expect(frame.getAttribute('src')).toStartWith('/?style-preview=')
    expect(await verifyStylePreview(server.runtime, tokenOf(frame))).toEqual({
      slug: 'default',
      options: {},
      layout: defaultThemeLayout,
    })

    await userEvent.click(screen.getByRole('radio', { name: /Quiet/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Colours' }))
    await userEvent.click(await screen.findByRole('radio', { name: /Dusk/ }))
    await waitFor(
      async () =>
        expect(
          await verifyStylePreview(
            server.runtime,
            tokenOf(screen.getByTitle('Preview of the website') as HTMLIFrameElement),
          ),
        ).toEqual({ slug: 'quiet', options: { palette: 'dusk' }, layout: defaultThemeLayout }),
      { timeout: 5000 },
    )
    // And the site shows it to whoever holds the signed address, while visitors see what's saved.
    const token = tokenOf(screen.getByTitle('Preview of the website') as HTMLIFrameElement)
    expect((await sitePage('/', { stylePreview: token })).theme.slug).toBe('quiet')
    expect((await sitePage('/')).theme.slug).toBe('default')

    // A phone's width, in a phone's frame.
    await userEvent.click(screen.getByRole('button', { name: 'Phone' }))
    expect(
      (screen.getByTitle('Preview of the website').parentElement as HTMLElement).style.maxWidth,
    ).toBe('402px')
  })
})

describe('the home page', () => {
  test('can be one of the site’s pages, with another listing the posts', async () => {
    const welcome = await api<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'welcome',
      title: 'Welcome',
      contentAst: { type: 'doc', content: [] },
      meta: {},
    })
    const blog = await api<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'blog',
      title: 'Blog',
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      meta: {},
    })
    openAdmin(browserAs('super_admin'), '/admin/settings')
    await userEvent.click(await screen.findByRole('radio', { name: /A page of the site’s/ }))
    const home = await screen.findByLabelText('Home page')
    await waitFor(() =>
      expect(within(home).getByRole('option', { name: 'Welcome (draft)' })).toBeTruthy(),
    )
    await userEvent.selectOptions(home, welcome.id)
    await screen.findByText(/It isn’t published yet/)
    await userEvent.selectOptions(screen.getByLabelText('Posts page'), blog.id)
    await userEvent.click(screen.getByRole('button', { name: 'Save home page' }))
    await waitFor(async () =>
      expect(await api('GET', '/api/settings/site.reading')).toEqual({
        key: 'site.reading',
        value: { homePage: welcome.id, postsPage: blog.id },
      }),
    )

    await userEvent.click(screen.getByRole('radio', { name: 'The latest posts' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save home page' }))
    await waitFor(async () =>
      expect(await api('GET', '/api/settings/site.reading')).toEqual({
        key: 'site.reading',
        value: { homePage: null, postsPage: null },
      }),
    )
  })
})

describe('sharing a draft', () => {
  test('a private link shows the draft on the site, until sharing is stopped', async () => {
    const draft = await api<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'coming-soon',
      title: 'Coming soon',
      contentAst: { type: 'doc', content: [] },
      meta: {},
    })
    openAdmin(browserAs('super_admin'), `/admin/content/page/edit?id=${draft.id}`)
    const panel = await screen.findByRole('region', { name: 'Share a preview' })
    await userEvent.selectOptions(within(panel).getByLabelText('Lasts'), '1')
    await userEvent.click(within(panel).getByRole('button', { name: 'Create a link' }))
    const link = (await within(panel).findByRole('textbox', {
      name: /^Preview link, until/,
    })) as HTMLInputElement
    expect(link.value).toStartWith('https://notes.example/?preview=')
    const token = new URL(link.value).searchParams.get('preview') ?? ''
    const shown = await sitePage('/', { preview: token })
    expect((shown.route as { post: { title: string } }).post.title).toBe('Coming soon')

    await userEvent.click(within(panel).getByRole('button', { name: 'Stop sharing' }))
    await waitFor(() =>
      expect(
        htmlOf(within(panel).queryByRole('textbox', { name: /^Preview link, until/ })),
      ).toBeNull(),
    )
    expect((await sitePage('/', { preview: token })).route.kind).toBe('notFound')
  })

  test('isn’t offered for what’s already public', async () => {
    const live = await api<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'already-live',
      title: 'Already live',
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      meta: {},
    })
    openAdmin(browserAs('super_admin'), `/admin/content/page/edit?id=${live.id}`)
    await screen.findByRole('heading', { name: 'Address' })
    expect(htmlOf(screen.queryByRole('region', { name: 'Share a preview' }))).toBeNull()
  })
})

describe('the Site panel', () => {
  test('lists social links, says when an address won’t do, and saves them in order', async () => {
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?panel=site')
    const card = (
      await screen.findByRole('heading', { name: 'Social links' }, { timeout: 5000 })
    ).closest('section') as HTMLElement
    within(card).getByText('No links yet.')
    // The logo card offers the theme's own mark until an image is chosen.
    await screen.findByText('No logo: the theme’s mark is shown.')

    await userEvent.click(within(card).getByRole('button', { name: 'Add a link' }))
    await userEvent.type(within(card).getByLabelText('Facebook address'), 'not an address')
    await within(card).findByText('Use a web address starting with https://.')
    expect(
      (within(card).getByRole('button', { name: 'Save links' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await userEvent.clear(within(card).getByLabelText('Facebook address'))
    await userEvent.type(
      within(card).getByLabelText('Facebook address'),
      'https://www.facebook.com/fieldnotes',
    )

    await userEvent.click(within(card).getByRole('button', { name: 'Add a link' }))
    await userEvent.selectOptions(within(card).getByLabelText('Network 2'), 'email')
    await userEvent.type(within(card).getByLabelText('Email address'), 'mailto:hi@notes.example')
    await userEvent.click(within(card).getByRole('button', { name: 'Move Email up' }))
    await userEvent.click(within(card).getByRole('button', { name: 'Save links' }))
    await within(card).findByText('Saved')

    const saved = await api<{ value: { links: { network: string; url: string }[] } }>(
      'GET',
      '/api/settings/site.social',
    )
    expect(saved.value.links).toEqual([
      { network: 'email', url: 'mailto:hi@notes.example' },
      { network: 'facebook', url: 'https://www.facebook.com/fieldnotes' },
    ])
  }, 30_000)
})
