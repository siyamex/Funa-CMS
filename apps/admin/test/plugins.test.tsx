import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { definePlugin, html, SDK_API_VERSION, z } from '@funa-cms/core-sdk'
import {
  type BlockSettingsProps,
  defineAdminPlugin,
  type EditorSlotProps,
} from '@funa-cms/core-sdk/admin'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * A plugin with both halves: a block offered in the page builder, set up in the plugin's own panel and
 * drawn by its server half as the site will; kept whole when the page is edited as text; and an editor
 * panel that reads the post and keeps a setting of its own on it.
 */

afterEach(() => cleanup())

const acme = definePlugin({
  slug: 'acme',
  name: 'Acme',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup({ content }) {
    content.registerBlock({
      name: 'pricing',
      label: 'Pricing',
      attrs: z.strictObject({ plan: z.string().min(1).max(40), price: z.number().int().min(0) }),
      render: ({ plan, price }) => html`<p class="acme-plan">${plan} costs ${price}</p>`,
    })
    content.extendPostMeta('page', { acmeRating: z.number().int().min(1).max(5).optional() })
  },
})

// Another plugin, with a block of its own and no admin half.
const beta = definePlugin({
  slug: 'beta',
  name: 'Beta',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup({ content }) {
    content.registerBlock({
      name: 'badge',
      label: 'Badge',
      attrs: z.object({}),
      render: () => html`<span>Beta</span>`,
    })
  },
})

function PricingSettings({ attrs, setAttrs, editable }: BlockSettingsProps) {
  return (
    <>
      <label className="flex flex-col text-xs">
        Plan
        <input
          value={typeof attrs['plan'] === 'string' ? attrs['plan'] : ''}
          disabled={!editable}
          onChange={(event) => setAttrs({ plan: event.target.value })}
        />
      </label>
      <label className="flex flex-col text-xs">
        Price
        <input
          type="number"
          value={typeof attrs['price'] === 'number' ? String(attrs['price']) : ''}
          disabled={!editable}
          onChange={(event) => setAttrs({ price: Number(event.target.value) })}
        />
      </label>
    </>
  )
}

const words = (nodes: readonly AstNode[]): number =>
  nodes.reduce(
    (total, node) =>
      total +
      (node.text ? node.text.split(/\s+/).filter(Boolean).length : 0) +
      words(node.content ?? []),
    0,
  )

function RatingPanel({ document }: EditorSlotProps) {
  const [refused, setRefused] = useState('')
  const rating = document.meta['acmeRating']
  return (
    <div>
      <p>Words so far: {words(document.contentAst.content)}</p>
      <label>
        Acme rating
        <select
          value={typeof rating === 'number' ? String(rating) : ''}
          disabled={!document.canEdit}
          onChange={(event) =>
            document.setMeta(
              'acmeRating',
              event.target.value === '' ? undefined : Number(event.target.value),
            )
          }
        >
          <option value="">None</option>
          {[1, 2, 3, 4, 5].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => {
          try {
            document.setMeta('seo', { title: 'Taken over' })
          } catch (error) {
            setRefused((error as Error).message)
          }
        }}
      >
        Try core’s settings
      </button>
      {refused ? <p>Refused: {refused}</p> : null}
    </div>
  )
}

const acmeAdmin = defineAdminPlugin({
  slug: 'acme',
  setup({ slots }) {
    slots.addFill('builder:blocks', {
      id: 'pricing',
      component: PricingSettings,
      meta: {
        type: 'acme:pricing',
        label: 'Pricing',
        hint: 'Plans and prices',
        create: () => ({ plan: 'Basic', price: 5 }),
      },
    })
    // Another plugin's type, which the server draws: not acme's to offer. And acme's own type that
    // the server doesn't draw. Neither is offered.
    slots.addFill('builder:blocks', {
      id: 'impostor',
      component: () => null,
      meta: { type: 'beta:badge', label: 'Impostor' },
    })
    slots.addFill('builder:blocks', {
      id: 'unserved',
      component: () => null,
      meta: { type: 'acme:unserved', label: 'Unserved' },
    })
    slots.addFill('editor:sidebar', {
      id: 'rating',
      component: RatingPanel,
      meta: { title: 'Acme' },
      when: ({ postType }) => postType === 'page',
    })
  },
})

let server: TestServer
let cookie = ''

beforeAll(async () => {
  server = await startTestServer('libsql', {}, { installedPlugins: [acme, beta], reloadable: true })
  await server.setUp()
  cookie = await server.signIn(ADMIN.email, ADMIN.password)
  const activated = await server.request('/api/settings/plugins.active', {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      value: [
        { slug: 'acme', options: {} },
        { slug: 'beta', options: {} },
      ],
    }),
  })
  expect(activated.status).toBe(200)
}, 60_000)
afterAll(() => server.stop())

const open = (path: string) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return openAdmin(browser, path, [acmeAdmin])
}
const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const elements = () => screen.getByRole('region', { name: 'Elements' })
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement
const postOf = async (id: string) =>
  (await (await server.request(`/api/posts/${id}`, { headers: { cookie } })).json()) as {
    contentAst: AstDoc
    contentHtml: string
    meta: Record<string, unknown>
    version: number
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

let pageId = ''

describe('a plugin’s block in the page builder', () => {
  test('is offered, set up in its own panel, drawn by the server, and saved', async () => {
    const view = open('/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title', {}, { timeout: 5000 }), 'Plans')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })

    const add = await within(elements()).findByRole('button', { name: /^Pricing/ })
    expect(add.textContent).toContain('Plans and prices')
    expect(htmlOf(within(elements()).queryByRole('button', { name: /Impostor/ }))).toBeNull()
    expect(htmlOf(within(elements()).queryByRole('button', { name: /Unserved/ }))).toBeNull()

    await userEvent.click(add)
    await within(outline()).findByRole('button', { name: 'Pricing' })
    await waitFor(
      () => expect(canvas().querySelector('.acme-plan')?.textContent).toBe('Basic costs 5'),
      {
        timeout: 5000,
      },
    )

    const plan = within(settings()).getByLabelText('Plan')
    await userEvent.clear(plan)
    await userEvent.type(plan, 'Team')
    await waitFor(
      () => expect(canvas().querySelector('.acme-plan')?.textContent).toBe('Team costs 5'),
      {
        timeout: 5000,
      },
    )
    // Settings the plugin refuses: the builder says the site won't show it, and why.
    await userEvent.clear(plan)
    await within(canvas()).findByText(
      /^The site won’t show it until its settings are fixed: plan/,
      {},
      { timeout: 5000 },
    )
    expect(canvas().querySelector('.acme-plan')).toBeNull()
    await userEvent.type(plan, 'Team')
    const price = within(settings()).getByLabelText('Price')
    await userEvent.clear(price)
    await userEvent.type(price, '12')
    await waitFor(
      () => expect(canvas().querySelector('.acme-plan')?.textContent).toBe('Team costs 12'),
      { timeout: 5000 },
    )

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    pageId = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const saved = await postOf(pageId)
      expect(find(saved.contentAst, 'acme:pricing')?.attrs).toEqual({ plan: 'Team', price: 12 })
      expect(saved.contentHtml).toContain('<p class="acme-plan">Team costs 12</p>')
    })
  }, 60_000)

  test('edited as text, the block is kept whole, and an editor panel keeps its own setting', async () => {
    open(`/admin/content/page/edit?id=${pageId}`)
    await screen.findByDisplayValue('Plans')
    await userEvent.click(screen.getByRole('button', { name: 'Write' }))
    await waitFor(() =>
      expect(document.querySelector('.ProseMirror .editor-preserved')?.textContent).toBe(
        'acme:pricing: kept as it is. Change it in the page builder.',
      ),
    )
    const element = document.querySelector('.ProseMirror') as HTMLElement & {
      editor: { commands: { insertContentAt: (at: number, text: string) => void } }
    }
    // Into the section's heading: the section opens at 1, its heading at 2.
    act(() => element.editor.commands.insertContentAt(2, 'Fresh '))

    // The panel reads the post as it stands, and keeps a setting of the plugin's own.
    const panel = (await screen.findByRole('heading', { name: 'Acme' })).closest(
      'section',
    ) as HTMLElement
    await within(panel).findByText(/^Words so far: \d+$/)
    await userEvent.selectOptions(within(panel).getByLabelText('Acme rating'), '4')
    await userEvent.click(within(panel).getByRole('button', { name: 'Try core’s settings' }))
    await within(panel).findByText('Refused: "seo" isn\'t a field a plugin may set')

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(
      async () => {
        const saved = await postOf(pageId)
        expect(saved.meta['acmeRating']).toBe(4)
        expect(saved.meta['seo']).toBeUndefined()
        expect(JSON.stringify(saved.contentAst)).toContain('Fresh')
        expect(find(saved.contentAst, 'acme:pricing')?.attrs).toEqual({ plan: 'Team', price: 12 })
        expect(JSON.stringify(saved.contentAst)).not.toContain('preservedBlock')
      },
      { timeout: 10_000 },
    )
  }, 60_000)
})
