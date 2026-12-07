import { afterEach, describe, expect, test } from 'bun:test'
import type { AstDoc } from '@funa-cms/shared'
import { toAstDoc } from '@funa-cms/shared'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Breadcrumb } from '../src/editor-v2/breadcrumb'
import { EditorContext } from '../src/editor-v2/context'
import { ContextMenu } from '../src/editor-v2/context-menu'
import { LeftPanel } from '../src/editor-v2/left-panel'
import { RightPanel } from '../src/editor-v2/right-panel'
import { useShortcuts } from '../src/editor-v2/shortcuts'
import { createEditorStore } from '../src/editor-v2/store'
import { TextToolbar } from '../src/editor-v2/text-toolbar'
import { Toolbar } from '../src/editor-v2/toolbar'

/**
 * The visual editor's screen, apart from the canvas (which needs a real browser's frame): its panels
 * and toolbar over a real store, and its keyboard shortcuts.
 */

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const text = (value: string) => ({ type: 'text', text: value })
const page = (): AstDoc => ({
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: { width: 'wide' },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
        { type: 'paragraph', content: [text('Words')] },
      ],
    },
  ],
})

function Harness({
  store,
  editable = true,
  saved = [] as string[],
}: {
  store: ReturnType<typeof createEditorStore>
  editable?: boolean
  saved?: string[]
}) {
  useShortcuts(
    store,
    () => [],
    { onSave: () => saved.push('save'), onClose: () => saved.push('close') },
    editable,
  )
  return (
    <EditorContext.Provider value={store}>
      <Toolbar
        title="Home"
        editable={editable}
        saveState="idle"
        unsaved={false}
        onSave={() => saved.push('save')}
        onClose={() => saved.push('close')}
        onHelp={() => {}}
        onHistory={() => {}}
      />
      <LeftPanel editable={editable} onChooseImage={() => saved.push('choose image')} />
      <RightPanel editable={editable} />
      <Breadcrumb />
    </EditorContext.Provider>
  )
}

const pick = (store: ReturnType<typeof createEditorStore>, ids: string[]) =>
  act(() => store.getState().select(ids))

const typesOf = (store: ReturnType<typeof createEditorStore>) =>
  toAstDoc(store.getState().model).content[0]?.content?.map((node) => node.type)

describe('adding by clicking', () => {
  test('puts the element in the selected section, selects it, and undo takes it away', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    const section = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'section',
    )
    pick(store, [section?.id as string])
    await userEvent.click(screen.getByRole('button', { name: 'Divider' }))
    expect(typesOf(store)).toEqual(['heading', 'paragraph', 'horizontalRule'])
    // It's the new element that's selected: the breadcrumb ends with it.
    expect(
      within(screen.getByRole('navigation', { name: 'Where you are' }))
        .getByRole('button', { name: 'Divider' })
        .getAttribute('aria-current'),
    ).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(typesOf(store)).toEqual(['heading', 'paragraph'])
    await userEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(typesOf(store)).toEqual(['heading', 'paragraph', 'horizontalRule'])
  })

  test('the search narrows what’s offered, and a ready-made section goes after the page’s last', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search elements' }), 'gallery')
    expect(screen.getByRole('button', { name: 'Gallery' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Divider' })).toBeNull()
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search elements' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search elements' }), 'zzzz')
    screen.getByText(/Nothing matches/)
    await userEvent.click(screen.getByRole('tab', { name: 'Sections' }))
    await userEvent.click(
      within(screen.getByRole('list', { name: 'Ready-made sections' })).getAllByRole(
        'button',
      )[0] as HTMLElement,
    )
    expect(toAstDoc(store.getState().model).content.map((node) => node.type)).toEqual([
      'section',
      'section',
    ])
  })

  test('nothing can be added when the page can’t be edited', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} editable={false} />)
    expect((screen.getByRole('button', { name: 'Divider' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('layers and properties', () => {
  test('layers show the page as a tree; picking one selects it and fills the properties', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Layers' }))
    within(screen.getByRole('tabpanel', { name: 'Layers' })).getByRole('button', { name: 'Page' })
    await userEvent.click(screen.getByRole('button', { name: 'Heading 2' }))
    const properties = screen.getByRole('complementary', { name: 'Properties' })
    within(properties).getByRole('heading', { name: 'Heading 2' })
    // Collapsing a layer hides what's under it, even with the selection inside it...
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Section' }))
    const layers = () => within(screen.getByRole('tabpanel', { name: 'Layers' }))
    expect(layers().queryByRole('button', { name: 'Heading 2' })).toBeNull()
    // ...and picking something in it again opens the way to it.
    pick(store, [])
    pick(store, [
      Object.values(store.getState().model.nodes).find((node) => node.type === 'paragraph')
        ?.id as string,
    ])
    expect(await layers().findByRole('button', { name: 'Heading 2' })).toBeTruthy()
    pick(store, [])
    within(properties).getByText(/1 section, 3 elements/)
  })

  test('hiding on a device is a step that can be undone, and leaves the element on the page', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )
    pick(store, [heading?.id as string])
    await userEvent.click(screen.getByRole('tab', { name: 'Advanced' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Phone' }))
    expect(toAstDoc(store.getState().model).content[0]?.content?.[0]?.attrs).toEqual({
      level: 2,
      design: { hidden: ['phone'] },
    })
    expect((screen.getByRole('checkbox', { name: 'Phone' }) as HTMLInputElement).checked).toBe(
      false,
    )
    expect((screen.getByRole('checkbox', { name: 'Desktop' }) as HTMLInputElement).checked).toBe(
      true,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(toAstDoc(store.getState().model).content[0]?.content?.[0]?.attrs).toEqual({ level: 2 })
  })

  test('a section’s anchor is checked as it’s typed, and kept in lower case', async () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    const section = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'section',
    )
    pick(store, [section?.id as string])
    await userEvent.click(screen.getByRole('tab', { name: 'Advanced' }))
    const anchor = screen.getByRole('textbox', { name: 'Link to this section as' })
    await userEvent.type(anchor, 'Pricing')
    expect(store.getState().model.nodes[section?.id as string]?.props['anchor']).toBe('pricing')
    await userEvent.clear(anchor)
    expect(store.getState().model.nodes[section?.id as string]?.props['anchor']).toBeUndefined()
    await userEvent.type(anchor, '9bad')
    screen.getByText(/Start with a letter/)
    expect(anchor.getAttribute('aria-invalid')).toBe('true')
  })
})

describe('keyboard shortcuts', () => {
  const press = (key: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(window, { key, ...init })

  test('undo, redo, duplicate, delete and escape work on the page', () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )
    pick(store, [heading?.id as string])
    press('d', { ctrlKey: true })
    expect(typesOf(store)).toEqual(['heading', 'heading', 'paragraph'])
    press('z', { ctrlKey: true })
    expect(typesOf(store)).toEqual(['heading', 'paragraph'])
    press('z', { ctrlKey: true, shiftKey: true })
    expect(typesOf(store)).toEqual(['heading', 'heading', 'paragraph'])
    press('Delete')
    expect(typesOf(store)).toEqual(['heading', 'paragraph'])
    press('y', { ctrlKey: true })
    // Escape climbs out: the element, its parent, then nothing.
    const [again] = Object.values(store.getState().model.nodes).filter(
      (node) => node.type === 'paragraph',
    )
    pick(store, [again?.id as string])
    press('Escape')
    expect(store.getState().selection.map((id) => store.getState().model.nodes[id]?.type)).toEqual([
      'section',
    ])
    press('Escape')
    expect(store.getState().selection).toEqual([])
  })

  test('devices, zoom, save and leaving, and alt-arrows move the selection', () => {
    const saved: string[] = []
    const store = createEditorStore(page())
    render(<Harness store={store} saved={saved} />)
    press('3', { ctrlKey: true })
    expect(store.getState().device).toBe('phone')
    press('1', { ctrlKey: true })
    expect(store.getState().device).toBe('desktop')
    press('=', { ctrlKey: true })
    expect(store.getState().zoom).toBeCloseTo(1.1)
    press('-', { ctrlKey: true })
    press('s', { ctrlKey: true })
    press('Escape')
    expect(saved).toEqual(['save', 'close'])
    const [p] = Object.values(store.getState().model.nodes).filter(
      (node) => node.type === 'paragraph',
    )
    pick(store, [p?.id as string])
    press('ArrowUp', { altKey: true })
    expect(typesOf(store)).toEqual(['paragraph', 'heading'])
  })

  test('they keep out of the way while typing, and do nothing when the page can’t be edited', async () => {
    const store = createEditorStore(page())
    render(
      <>
        <Harness store={store} />
        <input aria-label="A field" />
      </>,
    )
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )
    pick(store, [heading?.id as string])
    fireEvent.keyDown(screen.getByLabelText('A field'), { key: 'Delete', bubbles: true })
    expect(typesOf(store)).toEqual(['heading', 'paragraph'])
    cleanup()
    const locked = createEditorStore(page())
    render(<Harness store={locked} editable={false} />)
    locked
      .getState()
      .select([
        Object.values(locked.getState().model.nodes).find((node) => node.type === 'heading')
          ?.id as string,
      ])
    press('Delete')
    press('d', { ctrlKey: true })
    expect(typesOf(locked)).toEqual(['heading', 'paragraph'])
  })

  test('copy and paste go through the builder’s clipboard, so they work across pages and editors', () => {
    const store = createEditorStore(page())
    render(<Harness store={store} />)
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )
    pick(store, [heading?.id as string])
    press('c', { ctrlKey: true })
    expect(
      JSON.parse(localStorage.getItem('funa-cms:builder-clipboard') ?? '{}').nodes[0].type,
    ).toBe('heading')
    press('v', { ctrlKey: true })
    expect(typesOf(store)).toEqual(['heading', 'heading', 'paragraph'])
    // Another page: its own store, the same clipboard.
    cleanup()
    const other = createEditorStore({ type: 'doc', content: [{ type: 'section', content: [] }] })
    render(<Harness store={other} />)
    press('v', { ctrlKey: true })
    expect(toAstDoc(other.getState().model).content[0]?.content?.[0]?.type).toBe('heading')
    // Cut takes it away, and keeps it for pasting.
    const pasted = other.getState().selection
    expect(pasted).toHaveLength(1)
    press('x', { ctrlKey: true })
    expect(toAstDoc(other.getState().model).content[0]?.content).toEqual([])
  })
})

describe('the media tab', () => {
  test('offers the media library, to add a picture, and does nothing when the page can’t be edited', async () => {
    const asked: string[] = []
    const store = createEditorStore(page())
    render(<Harness store={store} saved={asked} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Media' }))
    await userEvent.click(screen.getByRole('button', { name: 'Choose from the media library' }))
    expect(asked).toEqual(['choose image'])
    cleanup()
    render(<Harness store={createEditorStore(page())} editable={false} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Media' }))
    expect(
      (screen.getByRole('button', { name: 'Choose from the media library' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })
})

describe('the right-click menu', () => {
  const open = (
    store: ReturnType<typeof createEditorStore>,
    id: string,
    closed: string[] = [],
    editable = true,
  ) =>
    render(
      <EditorContext.Provider value={store}>
        <ContextMenu
          at={{ x: 10, y: 10, id }}
          editable={editable}
          onClose={() => closed.push('closed')}
        />
      </EditorContext.Provider>,
    )

  test('duplicates, hides on the device and deletes what it was opened on, then closes', async () => {
    const store = createEditorStore(page())
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )?.id as string
    pick(store, [heading])
    const closed: string[] = []
    open(store, heading, closed)
    screen.getByRole('menu', { name: 'Heading 2' })
    await userEvent.click(screen.getByRole('menuitem', { name: /^Duplicate/ }))
    expect(typesOf(store)).toEqual(['heading', 'heading', 'paragraph'])
    expect(closed).toEqual(['closed'])
    cleanup()
    // The copy is what's selected now; the menu acts on the selection, so pick the original again.
    pick(store, [heading])
    open(store, heading)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Hide on desktop' }))
    expect(JSON.stringify(toAstDoc(store.getState().model))).toContain('"hidden":["desktop"]')
    cleanup()
    pick(store, [heading])
    open(store, heading)
    expect(screen.getByRole('menuitem', { name: 'Show on desktop' })).toBeTruthy()
    await userEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    expect(typesOf(store)).toEqual(['heading', 'paragraph'])
  })

  test('copies one element’s style and pastes it on another, as one step to undo', async () => {
    const store = createEditorStore(page())
    const [heading, paragraph] = [
      Object.values(store.getState().model.nodes).find((node) => node.type === 'heading')
        ?.id as string,
      Object.values(store.getState().model.nodes).find((node) => node.type === 'paragraph')
        ?.id as string,
    ]
    store.getState().setStyles(heading, 'desktop', { textColor: 'accent', fontSize: 'large' })
    pick(store, [heading])
    open(store, heading)
    expect(
      (screen.getByRole('menuitem', { name: 'Paste style' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Copy style' }))
    cleanup()
    pick(store, [paragraph])
    open(store, paragraph)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Paste style' }))
    expect(store.getState().model.nodes[paragraph]?.styles).toEqual({
      base: { textColor: 'accent', fontSize: 'large' },
    })
    // They don't share it: changing one leaves the other.
    store.getState().setStyles(heading, 'desktop', { textColor: 'contrast' })
    expect(store.getState().model.nodes[paragraph]?.styles).toEqual({
      base: { textColor: 'accent', fontSize: 'large' },
    })
    store.getState().undo()
    store.getState().undo()
    expect(store.getState().model.nodes[paragraph]?.styles).toBeUndefined()
  })

  test('select the parent, and nothing that changes the page when it can’t be edited; Escape closes it', async () => {
    const store = createEditorStore(page())
    const heading = Object.values(store.getState().model.nodes).find(
      (node) => node.type === 'heading',
    )?.id as string
    const closed: string[] = []
    open(store, heading, closed, false)
    for (const name of [
      /^Cut/,
      /^Paste(?! style)/,
      'Paste style',
      /^Duplicate/,
      'Hide on desktop',
      /^Delete/,
    ]) {
      expect((screen.getByRole('menuitem', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
    await userEvent.click(screen.getByRole('menuitem', { name: 'Select the parent' }))
    expect(store.getState().selection.map((id) => store.getState().model.nodes[id]?.type)).toEqual([
      'section',
    ])
    cleanup()
    open(store, heading, closed)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(closed).toEqual(['closed', 'closed'])
  })
})

describe('the format bar for typing', () => {
  const bar = (store: ReturnType<typeof createEditorStore>, id: string) =>
    render(
      <EditorContext.Provider value={store}>
        <TextToolbar box={{ top: 100, left: 20, width: 300, height: 30 }} zoom={1} id={id} />
      </EditorContext.Provider>,
    )
  const idOf = (store: ReturnType<typeof createEditorStore>, type: string) =>
    Object.values(store.getState().model.nodes).find((node) => node.type === type)?.id as string

  test('draws without looping, and its choices change the block as one undoable step each', async () => {
    const store = createEditorStore(page())
    const paragraph = idOf(store, 'paragraph')
    bar(store, paragraph)
    await userEvent.click(screen.getByRole('button', { name: 'Centre' }))
    expect(store.getState().model.nodes[paragraph]?.props['align']).toBe('center')
    expect(screen.getByRole('button', { name: 'Centre' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Align to the start' }))
    expect(store.getState().model.nodes[paragraph]?.props['align']).toBeUndefined()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Text size' }), 'large')
    await userEvent.click(screen.getByRole('button', { name: 'Accent colour' }))
    expect(store.getState().model.nodes[paragraph]?.styles).toEqual({
      base: { fontSize: 'large', textColor: 'accent' },
    })
    expect(
      (screen.getByRole('combobox', { name: 'Text size' }) as unknown as HTMLSelectElement).value,
    ).toBe('large')
    expect(screen.getByRole('button', { name: 'Accent colour' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    // On another device, its own style, and the desktop's left alone.
    act(() => store.getState().setDevice('phone'))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Text size' }), 'small')
    expect(store.getState().model.nodes[paragraph]?.styles).toEqual({
      base: { fontSize: 'large', textColor: 'accent' },
      phone: { fontSize: 'small' },
    })
  })

  test('makes a paragraph a list and back, and a list shows no word formatting', async () => {
    const store = createEditorStore(page())
    const paragraph = idOf(store, 'paragraph')
    bar(store, paragraph)
    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Bulleted list' }))
    expect(store.getState().model.nodes[paragraph]?.type).toBe('bulletList')
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bulleted list' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Numbered list' }))
    expect(store.getState().model.nodes[paragraph]?.type).toBe('orderedList')
    await userEvent.click(screen.getByRole('button', { name: 'Numbered list' }))
    expect(store.getState().model.nodes[paragraph]?.type).toBe('paragraph')
  })

  test('the link field refuses an address the site would drop, and Escape closes it', async () => {
    const store = createEditorStore(page())
    bar(store, idOf(store, 'heading'))
    await userEvent.click(screen.getByRole('button', { name: 'Link' }))
    const field = screen.getByRole('textbox', { name: 'Link address' })
    await userEvent.type(field, 'javascript:alert(1)')
    expect(field.getAttribute('class')).toContain('input-error')
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Link address' })).toBeNull()
  })
})
