import { afterEach, describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk/render'
import { type AstDoc, astDocSchema, problemsOf, toAstDoc, toPageModel } from '@funa-cms/shared'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorContext } from '../src/editor-v2/context'
import { canPlace } from '../src/editor-v2/ops'
import { READY_MADE } from '../src/editor-v2/presets'
import { RightPanel } from '../src/editor-v2/right-panel'
import { PanelServicesContext } from '../src/editor-v2/services'
import { createEditorStore } from '../src/editor-v2/store'

afterEach(cleanup)

const text = (value: string) => ({ type: 'text', text: value })
const page = (): AstDoc => ({
  type: 'doc',
  content: [
    {
      type: 'section',
      content: [
        {
          type: 'tabs',
          content: [
            { type: 'tab', attrs: { label: 'One' }, content: [] },
            { type: 'tab', attrs: { label: 'Two' }, content: [] },
          ],
        },
        {
          type: 'socialLinks',
          attrs: { links: [{ network: 'facebook', url: 'https://facebook.com/x' }] },
        },
        { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
      ],
    },
  ],
})

function open() {
  const store = createEditorStore(page())
  render(
    <EditorContext.Provider value={store}>
      <PanelServicesContext.Provider value={{ canWriteCode: false, choosePicture: () => {} }}>
        <RightPanel editable />
      </PanelServicesContext.Provider>
    </EditorContext.Provider>,
  )
  const find = (type: string) =>
    Object.values(store.getState().model.nodes).find((node) => node.type === type)?.id as string
  const pick = (id: string) => act(() => store.getState().select([id]))
  return { store, find, pick }
}

describe('lists of items', () => {
  test('tabs are listed, added, reordered and removed, each as one undoable step', async () => {
    const { store, find, pick } = open()
    const tabs = find('tabs')
    pick(tabs)
    screen.getByText('Tabs (2)')
    await userEvent.click(screen.getByRole('button', { name: 'Add a tab' }))
    const labels = () =>
      (store.getState().model.nodes[tabs]?.children ?? []).map(
        (id) => store.getState().model.nodes[id]?.props['label'],
      )
    expect(labels()).toEqual(['One', 'Two', 'Tab 3'])
    // The new one is selected, so its own words are one click away.
    expect(store.getState().selection.at(-1)).toBe(store.getState().model.nodes[tabs]?.children[2])
    pick(tabs)
    await userEvent.click(
      screen.getAllByRole('button', { name: /^Move .* up$/ }).at(2) as HTMLElement,
    )
    expect(labels()).toEqual(['One', 'Tab 3', 'Two'])
    await userEvent.click(screen.getAllByRole('button', { name: /^Remove / }).at(1) as HTMLElement)
    expect(labels()).toEqual(['One', 'Two'])
    act(() => store.getState().undo())
    expect(labels()).toEqual(['One', 'Tab 3', 'Two'])
  })

  test('a full list can’t grow, and says so', async () => {
    const { store, find, pick } = open()
    const tabs = find('tabs')
    pick(tabs)
    for (let i = 0; i < 10; i++) {
      pick(tabs)
      await userEvent.click(screen.getByRole('button', { name: 'Add a tab' }))
    }
    pick(tabs)
    expect(store.getState().model.nodes[tabs]?.children).toHaveLength(12)
    expect(screen.getByRole('button', { name: 'Add a tab' })).toHaveProperty('disabled', true)
    screen.getByText('That’s as many as one can hold.')
  })

  test('social links: add, change the network, a bad address is said so, remove', async () => {
    const { store, find, pick } = open()
    const social = find('socialLinks')
    pick(social)
    const links = () => store.getState().model.nodes[social]?.props['links'] as unknown[]
    await userEvent.click(screen.getByRole('button', { name: 'Add a link' }))
    expect(links()).toHaveLength(2)
    const address = screen.getByRole('textbox', { name: 'Link 2: address' })
    await userEvent.type(address, 'not a web address')
    screen.getByText('Use a full web address, starting https://')
    screen.getByText('Links without a valid address aren’t shown on the page.')
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Link 2: where it goes' }),
      'email',
    )
    expect((links()[1] as { network: string }).network).toBe('email')
    await userEvent.click(screen.getByRole('button', { name: 'Remove link 2' }))
    expect(links()).toHaveLength(1)
  })
})

describe('ready-made elements', () => {
  for (const entry of READY_MADE) {
    test(`${entry.name}: a valid page part that converts, draws, and goes where a part of its kind goes`, () => {
      const node = entry.make()
      const doc: AstDoc = { type: 'doc', content: [{ type: 'section', content: [node] }] }
      expect(astDocSchema.safeParse(doc).success).toBe(true)
      const model = toPageModel(doc)
      expect(problemsOf(model)).toEqual([])
      expect(JSON.stringify(toAstDoc(model))).toBe(JSON.stringify(doc))
      const html = renderAst(doc)
      expect(html.length).toBeGreaterThan(50)
      // None of its styles is dropped by the website.
      expect(html).not.toContain('undefined')
      const section = model.nodes[model.rootId]?.children[0] as string
      if (node.type !== 'section') expect(canPlace(model, section, node.type)).toBe(true)
      // Every call is a new one: nodes are known by identity.
      expect(entry.make()).not.toBe(node)
    })
  }

  test('the pricing table’s plans are three columns, one of them marked out', () => {
    const pricing = READY_MADE.find((entry) => entry.id === 'pricing')?.make()
    const plans = pricing?.content ?? []
    expect(plans).toHaveLength(3)
    const looks = plans.map((plan) => JSON.stringify(plan.attrs))
    expect(new Set(looks).size).toBe(2)
  })
})

describe('item names', () => {
  test('each item is listed under its own label', () => {
    const { find, pick } = open()
    pick(find('tabs'))
    screen.getByRole('button', { name: 'One' })
    screen.getByRole('button', { name: 'Two' })
  })
})
