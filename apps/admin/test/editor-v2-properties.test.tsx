import { afterEach, describe, expect, test } from 'bun:test'
import type { AstDoc } from '@funa-cms/shared'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorContext } from '../src/editor-v2/context'
import { RightPanel } from '../src/editor-v2/right-panel'
import { PanelServicesContext } from '../src/editor-v2/services'

/** The base-device styles of a node, for checking one value. */
const baseOf = (found: { styles?: unknown } | undefined): Record<string, string> =>
  (found?.styles as { base?: Record<string, string> } | undefined)?.base ?? {}

import { createEditorStore } from '../src/editor-v2/store'

/**
 * The right-hand panel, used as a person would: choosing an element, then its Content, Style and
 * Advanced tabs. Each change must reach the page as the right setting for the right device.
 */

afterEach(cleanup)

const text = (value: string) => ({ type: 'text', text: value })
const page = (): AstDoc => ({
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: { width: 'wide' },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
        { type: 'buttons', content: [{ type: 'button', attrs: { label: 'Go', href: '/go' } }] },
        {
          type: 'columns',
          content: [
            { type: 'column', content: [] },
            { type: 'column', content: [] },
          ],
        },
        { type: 'map', attrs: { zoom: 15 } },
        { type: 'embed', attrs: { provider: 'youtube', id: '' } },
        { type: 'html', attrs: { code: '<b>x</b>', height: 200 } },
      ],
    },
  ],
})

function open(
  options: {
    canWriteCode?: boolean
    picked?: { id: string; keys: { src: string; mediaId: string } }[]
  } = {},
) {
  const store = createEditorStore(page())
  const services = {
    canWriteCode: options.canWriteCode ?? false,
    choosePicture: (id: string, keys: { src: string; mediaId: string }) =>
      options.picked?.push({ id, keys }),
  }
  render(
    <EditorContext.Provider value={store}>
      <PanelServicesContext.Provider value={services}>
        <RightPanel editable />
      </PanelServicesContext.Provider>
    </EditorContext.Provider>,
  )
  const find = (type: string) =>
    Object.values(store.getState().model.nodes).find((node) => node.type === type)?.id as string
  const pick = (id: string) => act(() => store.getState().select([id]))
  const node = (id: string) => store.getState().model.nodes[id]
  return { store, find, pick, node }
}

describe('the content tab', () => {
  test('a heading’s level is a number, and its alignment is a choice that can be taken away', async () => {
    const { find, pick, node } = open()
    const heading = find('heading')
    pick(heading)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Level' }), '3')
    expect(node(heading)?.props['level']).toBe(3)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Align' }), 'center')
    expect(node(heading)?.props['align']).toBe('center')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Align' }), '')
    expect(node(heading)?.props['align']).toBeUndefined()
  })

  test('a button’s words and address; an address the site would refuse is said so and not kept', async () => {
    const { find, pick, node } = open()
    const button = find('button')
    pick(button)
    const label = screen.getByRole('textbox', { name: 'Words on the button' })
    await userEvent.clear(label)
    await userEvent.type(label, 'Start now')
    expect(node(button)?.props['label']).toBe('Start now')
    const where = screen.getByLabelText('Where it goes')
    await userEvent.clear(where)
    await userEvent.type(where, 'javascript:alert(1)')
    screen.getByText(/This kind of address isn’t allowed/)
    // Only what the site would draw is kept: half a word before the colon is just a relative address.
    expect(String(node(button)?.props['href'])).not.toContain('javascript:')
    await userEvent.clear(where)
    await userEvent.type(where, '/contact')
    expect(node(button)?.props['href']).toBe('/contact')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Open in a new tab' }))
    expect(node(button)?.props['newTab']).toBe(true)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Open in a new tab' }))
    expect(node(button)?.props['newTab']).toBeUndefined()
  })

  test('a row’s columns are counted, and fewer fold their content into the last', async () => {
    const { store, find, pick } = open()
    pick(find('columns'))
    const count = screen.getByRole('textbox', { name: 'Columns' })
    await userEvent.clear(count)
    await userEvent.type(count, '4')
    expect(store.getState().model.nodes[find('columns')]?.children).toHaveLength(4)
    fireEvent.keyDown(count, { key: 'ArrowDown' })
    expect(store.getState().model.nodes[find('columns')]?.children).toHaveLength(3)
  })

  test('a map takes pasted coordinates or a link, and a video a pasted address', async () => {
    const { find, pick, node } = open()
    pick(find('map'))
    await userEvent.type(screen.getByRole('textbox', { name: 'Place' }), 'nowhere')
    screen.getByText('No place found in that.')
    await userEvent.clear(screen.getByRole('textbox', { name: 'Place' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Place' }), '51.5072, -0.1276')
    expect(node(find('map'))?.props).toMatchObject({ lat: 51.5072, lon: -0.1276 })
    pick(find('embed'))
    const video = screen.getByRole('textbox', { name: 'Video' })
    await userEvent.type(video, 'https://example.com/x')
    screen.getByText('That isn’t a YouTube or Vimeo link.')
    await userEvent.clear(video)
    await userEvent.type(video, 'https://youtu.be/dQw4w9WgXcQ')
    expect(node(find('embed'))?.props).toMatchObject({ provider: 'youtube', id: 'dQw4w9WgXcQ' })
  })

  test('a section’s background picture is chosen from the library, for the right setting', async () => {
    const picked: { id: string; keys: { src: string; mediaId: string } }[] = []
    const { find, pick, node, store } = open({ picked })
    const section = find('section')
    pick(section)
    await userEvent.click(screen.getByRole('button', { name: 'Choose a picture' }))
    expect(picked).toEqual([
      { id: section, keys: { src: 'backgroundSrc', mediaId: 'backgroundMediaId' } },
    ])
    store.getState().setProps(section, { backgroundSrc: '/media/a.png', backgroundMediaId: 'm1' })
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(node(section)?.props['backgroundSrc']).toBeUndefined()
    expect(node(section)?.props['backgroundMediaId']).toBeUndefined()
  })

  test('HTML code can be changed only by someone who may write code', async () => {
    const without = open({ canWriteCode: false })
    without.pick(without.find('html'))
    screen.getByText(/Only someone who can write code/)
    expect(screen.queryByRole('textbox', { name: 'HTML' })).toBeNull()
    cleanup()
    const withCode = open({ canWriteCode: true })
    withCode.pick(withCode.find('html'))
    const code = screen.getByRole('textbox', { name: 'HTML' })
    fireEvent.change(code, { target: { value: '<i>new</i>' } })
    expect(withCode.node(withCode.find('html'))?.props['code']).toBe('<i>new</i>')
  })
})

describe('the style tab', () => {
  const style = async () => userEvent.click(screen.getByRole('tab', { name: 'Style' }))

  test('a desktop change is for every device; a phone’s own change leaves desktop alone, with a dot and a way back', async () => {
    const { store, find, pick, node } = open()
    const heading = find('heading')
    pick(heading)
    await style()
    await userEvent.click(screen.getByRole('button', { name: /^Text/ }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Weight' }), 'bold')
    expect(node(heading)?.styles).toEqual({ base: { fontWeight: 'bold' } })
    act(() => store.getState().setDevice('phone'))
    // Shows what it inherits, with no dot and nothing to reset.
    expect(
      (screen.getByRole('combobox', { name: 'Weight' }) as unknown as HTMLSelectElement).value,
    ).toBe('bold')
    expect(screen.queryByRole('button', { name: /^Reset Weight/ })).toBeNull()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Weight' }), 'light')
    expect(node(heading)?.styles).toEqual({
      base: { fontWeight: 'bold' },
      phone: { fontWeight: 'light' },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Reset Weight to what it inherits' }))
    expect(node(heading)?.styles).toEqual({ base: { fontWeight: 'bold' } })
    // And the device switch itself isn't a step to undo.
    expect(store.getState().past.at(-1)?.label).toBe('Change style')
  })

  test('sizes take a named step or a length of one’s own, typed, with units, or nudged by the keys', async () => {
    const { find, pick, node } = open()
    const heading = find('heading')
    pick(heading)
    await style()
    await userEvent.click(screen.getByRole('button', { name: /^Text/ }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Text size: choice' }),
      'large',
    )
    expect(node(heading)?.styles).toEqual({ base: { fontSize: 'large' } })
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Text size: choice' }),
      'custom',
    )
    const length = screen.getByRole('textbox', { name: 'Text size: length' })
    await userEvent.clear(length)
    await userEvent.type(length, '1.5rem')
    expect(node(heading)?.styles).toEqual({ base: { fontSize: '1.5rem' } })
    fireEvent.keyDown(length, { key: 'ArrowUp' })
    expect(baseOf(node(heading))['fontSize']).toBe('1.6rem')
    fireEvent.keyDown(length, { key: 'ArrowUp', shiftKey: true })
    expect(baseOf(node(heading))['fontSize']).toBe('2.6rem')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Text size: unit' }), 'px')
    expect(baseOf(node(heading))['fontSize']).toBe('2.6px')
    // Not a length: said so, and kept out of the page.
    await userEvent.clear(length)
    await userEvent.type(length, 'big')
    screen.getByText(/A number with px, rem, em/)
    expect(baseOf(node(heading))['fontSize']).toBe('2.6px')
  })

  test('the box around an element: pick a side of the diagram, then set it', async () => {
    const { find, pick, node } = open()
    const section = find('section')
    pick(section)
    await style()
    const diagram = screen.getByRole('group', { name: 'Spacing around and inside' })
    await userEvent.click(within(diagram).getByRole('button', { name: /^Padding top/ }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Padding top: choice' }),
      'large',
    )
    await userEvent.click(within(diagram).getByRole('button', { name: /^Space below/ }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Space below: choice' }),
      'custom',
    )
    const length = screen.getByRole('textbox', { name: 'Space below: length' })
    await userEvent.clear(length)
    await userEvent.type(length, '32')
    expect(node(section)?.styles).toEqual({ base: { paddingTop: 'large', marginBottom: '32px' } })
    expect(within(diagram).getByRole('button', { name: 'Padding top: large' })).toBeTruthy()
    expect(within(diagram).getByRole('button', { name: 'Space below: 32px' })).toBeTruthy()
  })

  test('colour, a gradient that goes together or not at all, opacity and each corner', async () => {
    const { find, pick, node } = open()
    const section = find('buttons')
    pick(section)
    await style()
    await userEvent.click(screen.getByRole('button', { name: /^Background/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Background colour: Accent' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Gradient' }))
    expect(baseOf(node(section))['gradient']).toBe('135,#6366f1,#ec4899')
    fireEvent.change(screen.getByLabelText('Gradient to'), { target: { value: '#112233' } })
    expect(baseOf(node(section))['gradient']).toBe('135,#6366f1,#112233')
    const opacity = screen.getByRole('textbox', { name: 'Opacity (%)' })
    await userEvent.type(opacity, '80')
    expect(baseOf(node(section))['opacity']).toBe('80')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Gradient' }))
    expect(baseOf(node(section))['gradient']).toBeUndefined()
    await userEvent.click(screen.getByRole('button', { name: /^Border/ }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Top start: choice' }),
      'full',
    )
    expect(baseOf(node(section))['cornerTopStart']).toBe('full')
  })

  test('what changes under the pointer is its own, apart from the element’s look', async () => {
    const { find, pick, node } = open()
    const button = find('button')
    pick(button)
    await style()
    await userEvent.click(screen.getByRole('button', { name: /^On hover/ }))
    await userEvent.click(
      within(screen.getByRole('tabpanel', { name: 'Style' })).getAllByRole('button', {
        name: 'Background: Accent',
      })[0] as HTMLElement,
    )
    expect(node(button)?.styles).toEqual({ whenHovered: { background: 'accent' } })
  })

  test('an element that takes its look from where it sits says so', async () => {
    const { store, find, pick } = open()
    act(() =>
      store.getState().change('Add', (model) => {
        const parent = model.nodes[find('section')]
        if (!parent) return
        parent.children.push('sp')
        model.nodes['sp'] = {
          id: 'sp',
          type: 'spacer',
          parentId: parent.id,
          children: [],
          props: {},
        }
      }),
    )
    pick('sp')
    await style()
    screen.getByText(/takes its look from where it sits/)
  })
})

describe('the advanced tab', () => {
  test('motion: how it comes into view and what it does under the pointer, each on its own', async () => {
    const { find, pick, node } = open()
    const heading = find('heading')
    pick(heading)
    await userEvent.click(screen.getByRole('tab', { name: 'Advanced' }))
    await userEvent.click(screen.getByRole('button', { name: /^Motion/ }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'When it comes into view' }),
      'rise',
    )
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Under the pointer' }),
      'lift',
    )
    expect(node(heading)?.styles).toEqual({ animation: 'rise', hover: 'lift' })
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'When it comes into view' }),
      '',
    )
    expect(node(heading)?.styles).toEqual({ hover: 'lift' })
  })

  test('with several elements picked, there’s no settings panel to confuse them', async () => {
    const { store, find } = open()
    act(() => store.getState().select([find('heading'), find('buttons')]))
    screen.getByRole('heading', { name: '2 elements' })
    expect(screen.queryByRole('tab', { name: 'Style' })).toBeNull()
  })

  test('with nothing picked, the page, and the way to the site’s colours and fonts', () => {
    open()
    const link = screen.getByRole('link', { name: 'Open the theme editor' })
    expect(link.getAttribute('href')).toBe('/admin/theme/edit?panel=styles')
    expect(link.getAttribute('target')).toBe('_blank')
  })
})
