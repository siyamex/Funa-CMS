import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode, Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, openAdmin } from './browser'

/**
 * Tabs, accordions, sliders, icons, social links, maps and audio, added and set up in the page builder
 * as people do it, then saved to a real server.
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

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const elements = () => screen.getByRole('region', { name: 'Elements' })
const pick = (name: RegExp) => userEvent.click(within(outline()).getByRole('button', { name }))
const add = (name: RegExp) => userEvent.click(within(elements()).getByRole('button', { name }))
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement
const retype = async (label: string, value: string) => {
  const input = within(settings()).getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, value)
}

const find = (doc: AstDoc, type: string): AstNode | undefined => {
  let found: AstNode | undefined
  const walk = (nodes: readonly AstNode[]) => {
    for (const node of nodes) {
      if (!found && node.type === type) found = node
      walk(node.content ?? [])
    }
  }
  walk(doc.content)
  return found
}

describe('interactive elements in the page builder', () => {
  test('each is added, set up and saved', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'Interactive')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })

    // Tabs: two to start, a third added and named.
    await add(/^Tabs/)
    await within(outline()).findByRole('button', { name: 'Tab: Tab 2' })
    await pick(/^Tabs$/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Add a tab' }))
    await within(outline()).findByRole('button', { name: 'Tab: Tab 3' })
    await retype('Tab name', 'Prices')
    await within(outline()).findByRole('button', { name: 'Tab: Prices' })
    await waitFor(() =>
      expect(
        [...canvas().querySelectorAll('.of-tabs__label')].map((label) => label.textContent),
      ).toEqual(['Tab 1', 'Tab 2', 'Prices']),
    )

    // An accordion: one open at a time, its first item open to begin with.
    await add(/^Accordion/)
    await pick(/^Accordion$/)
    await userEvent.click(within(settings()).getByLabelText('Keep one open at a time'))
    await pick(/^Item: A question people ask/)
    await retype('Question or title', 'Is parking free?')
    await userEvent.click(within(settings()).getByLabelText('Open when the page loads'))
    await within(outline()).findByRole('button', { name: 'Item: Is parking free?' })

    // An icon that means something.
    await add(/^Icon A small picture/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'heart' }))
    await userEvent.type(within(settings()).getByLabelText('What it means'), 'Loved')
    await waitFor(() =>
      expect(canvas().querySelector('.of-icon[role="img"]')?.getAttribute('aria-label')).toBe(
        'Loved',
      ),
    )

    // Social links: an address that isn't one says so, and isn't shown.
    await add(/^Social links/)
    await within(canvas()).findByText('Add links in the settings')
    await userEvent.click(within(settings()).getByRole('button', { name: 'Add a link' }))
    await userEvent.type(within(settings()).getByLabelText('Link 1: address'), 'instagram.com/us')
    await within(settings()).findByText('Use a full web address, starting https://')
    expect(canvas().querySelector('.of-social__link')).toBeNull()
    await retype('Link 1: address', 'https://instagram.com/us')
    await waitFor(() =>
      expect(canvas().querySelector('.of-social__link')?.getAttribute('aria-label')).toBe(
        'Instagram',
      ),
    )

    // A map from a link to the place, keeping the link's zoom.
    await add(/^Map/)
    await userEvent.type(
      within(settings()).getByLabelText('Place'),
      'https://www.openstreetmap.org/#map=17/48.85837/2.29448',
    )
    await within(settings()).findByText('Zoom: 17')
    await waitFor(() =>
      expect(canvas().querySelector('.of-map iframe')?.getAttribute('src')).toContain(
        'marker=48.85837%2C2.29448',
      ),
    )
    await retype('Place', 'nowhere')
    await within(settings()).findByText(
      'That isn’t a place. Paste coordinates, or a link from a map.',
    )

    // Audio from an address.
    await add(/^Audio/)
    await userEvent.type(within(settings()).getByLabelText('Address'), '/media/talk.mp3')
    await userEvent.type(within(settings()).getByLabelText('Title'), 'A talk')
    await waitFor(() => expect(canvas().querySelector('.of-audio audio')).not.toBeNull())

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), {
      timeout: 10_000,
    })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const response = await server.request(`/api/posts/${id}`, {
        headers: { cookie: cookies.super_admin },
      })
      const saved = (await response.json()) as { contentAst: AstDoc; contentHtml: string }
      expect(find(saved.contentAst, 'accordion')?.attrs).toEqual({ single: true })
      expect(find(saved.contentAst, 'accordionItem')?.attrs).toEqual({
        label: 'Is parking free?',
        open: true,
      })
      expect(find(saved.contentAst, 'map')?.attrs).toEqual({
        lat: 48.85837,
        lon: 2.29448,
        zoom: 17,
      })
      expect(find(saved.contentAst, 'icon')?.attrs).toMatchObject({ name: 'heart', label: 'Loved' })
      expect(saved.contentHtml).toContain('data-of-tabs=""')
      expect(saved.contentHtml).toContain('<h3 class="of-tabs__label">Prices</h3>')
      expect(saved.contentHtml).toContain('data-of-single=""')
      expect(saved.contentHtml).toContain('href="https://instagram.com/us"')
      expect(saved.contentHtml).toContain(
        '<audio controls="" preload="metadata" src="/media/talk.mp3"',
      )
    })
  }, 30_000)
  test('widgets and motion: added from the palette, set up, and saved for the site', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'Widgets')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })

    await add(/^Counter/)
    await retype('Number', '1200')
    await retype('What it counts', 'Trees planted')
    await waitFor(() =>
      expect(canvas().querySelector('[data-of-count]')?.getAttribute('data-of-count')).toBe('1200'),
    )

    await add(/^Progress bar/)
    await retype('Label', 'Funding')

    await add(/^Notice/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Warning' }))
    await waitFor(() => expect(canvas().querySelector('.of-notice--warning')).not.toBeNull())

    await add(/^Star rating/)
    await userEvent.click(within(settings()).getByRole('button', { name: '4.5 out of 5' }))
    await waitFor(() =>
      expect(canvas().querySelector('.of-rating__stars')?.getAttribute('aria-label')).toBe(
        '4.5 out of 5',
      ),
    )

    await add(/^Icon box/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'truck' }))
    await retype('Title', 'Free delivery')
    await userEvent.type(within(settings()).getByLabelText('Link'), '/delivery')
    await within(outline()).findByRole('button', { name: 'Icon box: Free delivery' })

    // A hover effect and one of the newer ways in, for the icon box.
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }))
    await userEvent.selectOptions(
      within(settings()).getByLabelText('When the pointer is over it'),
      'lift',
    )
    await userEvent.selectOptions(
      within(settings()).getByLabelText('As it scrolls into view'),
      'slide-start',
    )

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), {
      timeout: 10_000,
    })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const response = await server.request(`/api/posts/${id}`, {
        headers: { cookie: cookies.super_admin },
      })
      const saved = (await response.json()) as { contentAst: AstDoc; contentHtml: string }
      expect(find(saved.contentAst, 'counter')?.attrs).toMatchObject({
        value: 1200,
        label: 'Trees planted',
      })
      expect(find(saved.contentAst, 'notice')?.attrs).toMatchObject({ tone: 'warning' })
      expect(find(saved.contentAst, 'rating')?.attrs).toMatchObject({ value: 4.5 })
      expect(find(saved.contentAst, 'iconBox')?.attrs).toMatchObject({
        icon: 'truck',
        title: 'Free delivery',
        href: '/delivery',
        design: { hover: 'lift', animation: 'slide-start' },
      })
      expect(saved.contentHtml).toContain('role="progressbar"')
      expect(saved.contentHtml).toContain('aria-label="Funding"')
      expect(saved.contentHtml).toContain('of-hover--lift')
      expect(saved.contentHtml).toContain('of-anim--slide-start')
    })
  }, 30_000)
})
