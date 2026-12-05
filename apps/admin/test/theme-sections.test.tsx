import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { type Role, STYLE_PREVIEW_PARAM, THEMES_PATH } from '@funa-cms/shared'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { verifyStylePreview } from '../../server/src/services/previews'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { usePreviewInspector } from '../src/theme/preview-inspector'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * The theme editor's Sections tab: the home page as a list of sections, put in order, hidden, added,
 * filled in and removed; what the header, footer and posts show; and the preview, where clicking a
 * part of the page chooses it.
 */

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

/** Stands in for the website: one theme laid out in sections, and one that lays out its own. */
const site = {
  render: async (request: Request) => {
    if (new URL(request.url).pathname !== THEMES_PATH) {
      return new Response('Not found', { status: 404 })
    }
    return Response.json({
      themes: [
        {
          slug: 'harbor',
          name: 'Harbor',
          version: '1.0.0',
          description: null,
          menus: { primary: 'Main menu' },
          style: null,
          sections: {
            supports: ['intro', 'featured', 'latest', 'topics', 'cta', 'text'],
            defaults: [
              {
                id: 'intro',
                type: 'intro',
                hidden: false,
                settings: { heading: '', text: '', buttonLabel: '', buttonUrl: '' },
              },
              {
                id: 'featured',
                type: 'featured',
                hidden: false,
                settings: { title: 'Latest news', count: 3 },
              },
              { id: 'latest', type: 'latest', hidden: false, settings: { title: '' } },
              { id: 'topics', type: 'topics', hidden: false, settings: { title: '' } },
            ],
          },
        },
        {
          slug: 'plain',
          name: 'Plain',
          version: '1.0.0',
          description: null,
          menus: {},
          style: null,
          sections: null,
        },
      ],
    })
  },
}

beforeAll(async () => {
  server = await startTestServer('libsql', {}, { site })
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
  return (response.status === 204 ? undefined : await response.json()) as T
}

const look = () =>
  api<{ value: { slug: string; options: Record<string, unknown> } }>(
    'GET',
    '/api/settings/theme.active',
  ).then((result) => result.value)

const useTheme = (slug: string, options: Record<string, unknown> = {}) =>
  api('PUT', '/api/settings/theme.active', { value: { slug, options } })

const homeList = () => screen.getByRole('list', { name: 'Home page sections' })
const sectionNames = () =>
  within(homeList())
    .getAllByRole('listitem')
    .map((row) => row.querySelector('.truncate')?.textContent)

describe('the Sections tab', () => {
  test('lists the theme’s sections, which are put in order, hidden, added, filled in and removed', async () => {
    await useTheme('harbor')
    openAdmin(browserAs('super_admin'), '/admin/theme/edit')
    // It opens on Sections, with the theme's own arrangement.
    await screen.findByRole('list', { name: 'Home page sections' })
    expect(screen.getByRole('tab', { name: 'Sections' }).getAttribute('aria-selected')).toBe('true')
    expect(sectionNames()).toEqual(['Welcome banner', 'Latest news', 'Latest posts', 'Topics'])

    // Moved without dragging, for keyboards and screen readers.
    await userEvent.click(screen.getByRole('button', { name: 'Move Topics up' }))
    expect(sectionNames()).toEqual(['Welcome banner', 'Latest news', 'Topics', 'Latest posts'])
    await userEvent.click(screen.getByRole('button', { name: 'Hide Latest news' }))
    expect(
      screen.getByRole('button', { name: 'Show Latest news' }).getAttribute('aria-pressed'),
    ).toBe('true')

    // A new section goes above the posts, and opens to be filled in.
    await userEvent.click(screen.getByRole('button', { name: 'Add section' }))
    // The posts are listed once, so they aren't offered again.
    const adding = screen.getByRole('region', { name: 'Add a section' })
    expect(htmlOf(within(adding).queryByRole('button', { name: /^Latest posts/ }))).toBeNull()
    await userEvent.click(within(adding).getByRole('button', { name: /^Text/ }))
    await userEvent.type(await screen.findByLabelText('Heading'), 'About us')
    await userEvent.type(screen.getByLabelText('Text'), 'We write about boats.')
    await userEvent.click(screen.getByRole('button', { name: 'All sections' }))
    expect(sectionNames()).toEqual([
      'Welcome banner',
      'Latest news',
      'Topics',
      'About us',
      'Latest posts',
    ])

    // The welcome banner is removed from its settings; the posts can't be.
    await userEvent.click(within(homeList()).getByRole('button', { name: /^Welcome banner/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await userEvent.click(within(homeList()).getByRole('button', { name: /^Latest posts/ }))
    await screen.findByText(/Always on the page/)
    expect(htmlOf(screen.queryByRole('button', { name: 'Remove' }))).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'All sections' }))

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    const saved = await look()
    expect(saved.slug).toBe('harbor')
    const home = (saved.options['layout'] as { home: unknown[] }).home
    expect(home).toMatchObject([
      { id: 'featured', type: 'featured', hidden: true },
      { id: 'topics', type: 'topics', hidden: false },
      {
        id: 'text',
        type: 'text',
        hidden: false,
        settings: { heading: 'About us', text: 'We write about boats.' },
      },
      { id: 'latest', type: 'latest' },
    ])
  }, 30_000)

  test('typing in a field is one step to undo, and the preview shows the arrangement', async () => {
    await useTheme('harbor')
    openAdmin(browserAs('super_admin'), '/admin/theme/edit')
    await userEvent.click(
      within(await screen.findByRole('list', { name: 'Home page sections' })).getByRole('button', {
        name: /^Latest news/,
      }),
    )
    const title = (await screen.findByLabelText('Title')) as HTMLInputElement
    await userEvent.clear(title)
    await userEvent.type(title, 'Fresh')
    await userEvent.click(screen.getByRole('button', { name: '1' }))
    expect(screen.getByRole('button', { name: '1' }).getAttribute('aria-pressed')).toBe('true')

    // The preview's signed look carries the sections as they are now.
    const tokenOf = () =>
      new URL(
        screen.getByTitle('Preview of the website').getAttribute('src') ?? '',
        'http://localhost',
      ).searchParams.get(STYLE_PREVIEW_PARAM) ?? ''
    await waitFor(
      async () => {
        const preview = await verifyStylePreview(server.runtime, tokenOf())
        expect(preview?.layout.home?.[1]).toMatchObject({
          id: 'featured',
          settings: { title: 'Fresh', count: 1 },
        })
      },
      { timeout: 5000 },
    )

    // The count was its own step; the typing before it, however long, was one.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: '3' }).getAttribute('aria-pressed')).toBe('true')
    expect(title.value).toBe('Fresh')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(title.value).toBe('Latest news')
  }, 30_000)

  test('a button’s link that won’t do is said plainly', async () => {
    await useTheme('harbor')
    openAdmin(browserAs('super_admin'), '/admin/theme/edit')
    await userEvent.click(
      within(await screen.findByRole('list', { name: 'Home page sections' })).getByRole('button', {
        name: /^Welcome banner/,
      }),
    )
    await userEvent.type(await screen.findByLabelText('Button link'), 'contact page')
    await screen.findByText(/Use a path such as \/contact/)
    await userEvent.clear(screen.getByLabelText('Button link'))
    await userEvent.type(screen.getByLabelText('Button link'), '/contact')
    expect(htmlOf(screen.queryByText(/Use a path such as \/contact/))).toBeNull()
  })

  test('the header, footer and posts show what’s switched on, and theme switches keep it', async () => {
    await useTheme('harbor')
    openAdmin(browserAs('super_admin'), '/admin/theme/edit')
    await userEvent.click(await screen.findByRole('button', { name: 'Header' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /^Search/ }))
    await userEvent.click(screen.getByRole('button', { name: 'All sections' }))
    await userEvent.click(screen.getByRole('button', { name: 'Post pages' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /^Related posts/ }))
    await userEvent.click(screen.getByRole('button', { name: 'All sections' }))

    // Another theme, from the switcher at the top: the switches stay, the sections are its own.
    await userEvent.click(screen.getByRole('button', { name: /Change the theme/ }))
    expect(screen.getByRole('tab', { name: 'Styles' }).getAttribute('aria-selected')).toBe('true')
    await userEvent.click(screen.getByRole('radio', { name: /Plain/ }))
    await userEvent.click(screen.getByRole('tab', { name: 'Sections' }))
    await screen.findByText(/lays out its home page itself/)

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    const saved = await look()
    expect(saved.slug).toBe('plain')
    expect(saved.options['layout']).toMatchObject({
      header: { search: false, sticky: true },
      post: { related: false, share: true },
    })
    expect((saved.options['layout'] as Record<string, unknown>)['home']).toBeUndefined()
    await useTheme('harbor')
  }, 30_000)

  test('old addresses open the tab and group they meant', async () => {
    await useTheme('harbor')
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?panel=direction')
    expect(
      (await screen.findByRole('tab', { name: 'Settings' })).getAttribute('aria-selected'),
    ).toBe('true')
    expect(screen.getByRole('button', { name: 'Direction' }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    await screen.findByRole('radio', { name: 'Right to left' })
    // The arrow keys move between the tabs.
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Settings' }), { key: 'ArrowLeft' })
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Styles' }).getAttribute('aria-selected')).toBe(
        'true',
      ),
    )
    expect(screen.getByRole('button', { name: 'Colours' }).getAttribute('aria-expanded')).toBe(
      'false',
    )
  })
})

/** The inspector on its own, over a page drawn into a frame as a theme would mark it. */
function Inspected({ onSelect }: { onSelect: (id: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState(true)
  const inspector = usePreviewInspector({
    frame,
    inspecting,
    selected,
    onSelect,
    describe: (id, kind) => `${kind}: ${id}`,
  })
  return (
    <>
      <iframe ref={frame} title="Page" />
      <button
        type="button"
        onClick={() => {
          const doc = frame.current?.contentDocument as Document
          doc.body.innerHTML = `
            <header data-fk-section="header" data-fk-label="header"><a href="/">Home</a></header>
            <section data-fk-section="hello" data-fk-label="text"><a href="/more">More</a></section>
            <section data-fk-section="book" data-fk-label="cta"><p>Book</p></section>`
          inspector.onLoad()
        }}
      >
        Load
      </button>
      <button type="button" onClick={() => setSelected('book')}>
        Choose book
      </button>
      <button type="button" onClick={() => setInspecting(false)}>
        Browse
      </button>
    </>
  )
}

describe('the preview inspector', () => {
  test('a click on a marked part chooses it, the chosen one is outlined, and browsing lets links be', async () => {
    const chosen: string[] = []
    render(<Inspected onSelect={(id) => chosen.push(id)} />)
    // The test's browser doesn't load frames, so the frame is given a page of its own.
    const doc = document.implementation.createHTMLDocument('Page')
    if (!doc.defaultView) {
      Object.defineProperty(doc, 'defaultView', {
        value: {
          location: { pathname: '/' },
          scrollY: 0,
          innerWidth: 1024,
          addEventListener() {},
          scrollTo() {},
        },
      })
    }
    Object.defineProperty(screen.getByTitle('Page'), 'contentDocument', { value: doc })
    fireEvent.click(screen.getByRole('button', { name: 'Load' }))
    expect(doc.querySelector('style[data-fk-inspector]')).not.toBeNull()
    expect(doc.documentElement.hasAttribute('data-fk-inspect')).toBe(true)

    // Pointing at a part names it; a click on a link inside it chooses the part instead.
    const link = doc.querySelector('a[href="/more"]') as HTMLElement
    link.dispatchEvent(
      new MouseEvent('mouseover', {
        bubbles: true,
      }),
    )
    const label = doc.querySelector('.fk-inspector-label') as HTMLElement
    expect(label.hidden).toBe(false)
    expect(label.textContent).toBe('text: hello')
    const click = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    })
    link.dispatchEvent(click)
    expect(chosen).toEqual(['hello'])
    expect(click.defaultPrevented).toBe(true)

    // Chosen in the editor, it's outlined, and only it.
    fireEvent.click(screen.getByRole('button', { name: 'Choose book' }))
    await waitFor(() =>
      expect(
        [...doc.querySelectorAll('[data-fk-selected]')].map((each) =>
          each.getAttribute('data-fk-section'),
        ),
      ).toEqual(['book']),
    )

    // Browsing, clicks are the page's own again.
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    await waitFor(() => expect(doc.documentElement.hasAttribute('data-fk-inspect')).toBe(false))
    const another = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    })
    ;(doc.querySelector('section[data-fk-section="book"] p') as HTMLElement).dispatchEvent(another)
    expect(chosen).toEqual(['hello'])
    expect(another.defaultPrevented).toBe(false)
  })
})
