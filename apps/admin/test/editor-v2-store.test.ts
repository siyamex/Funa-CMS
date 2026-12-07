import { describe, expect, test } from 'bun:test'
import { type AstDoc, problemsOf, resolveDesign, stylesOf, toAstDoc } from '@funa-cms/shared'
import { fragmentOfAst, isWithin, outermost, pathTo } from '../src/editor-v2/ops'
import { createEditorStore, GROUP_MS, isDirty, MAX_STEPS, storedDoc } from '../src/editor-v2/store'

const text = (value: string) => ({ type: 'text', text: value })
const heading = (value: string) => ({
  type: 'heading',
  attrs: { level: 2 },
  content: [text(value)],
})
const section = (...content: AstDoc['content']) => ({
  type: 'section',
  attrs: { width: 'wide' },
  content,
})

const page = (): AstDoc => ({
  type: 'doc',
  content: [
    section(heading('One'), { type: 'spacer' }),
    section({
      type: 'columns',
      content: [
        { type: 'column', content: [heading('Left')] },
        { type: 'column', content: [] },
      ],
    }),
  ],
})

const open = () => createEditorStore(page())
const idsOf = (store: ReturnType<typeof open>, type: string) =>
  Object.values(store.getState().model.nodes)
    .filter((node) => node.type === type)
    .map((node) => node.id)
const doc = (store: ReturnType<typeof open>) => toAstDoc(store.getState().model)
const sound = (store: ReturnType<typeof open>) =>
  expect(problemsOf(store.getState().model)).toEqual([])

describe('the editor’s store', () => {
  test('opens a page without changing it, and a page nobody changed keeps its mark', () => {
    const store = open()
    expect(doc(store)).toEqual(page())
    expect(isDirty(store.getState())).toBe(false)
    expect(storedDoc(store.getState())).toEqual(page())
    const [spacer] = idsOf(store, 'spacer')
    store.getState().remove([spacer as string])
    // Changed, so what's saved says the new editor saved it.
    expect(storedDoc(store.getState()).attrs).toEqual({ editor: 2 })
  })

  test('adds an element where it can go, selects it, and undo and redo bring it and take it away', () => {
    const store = open()
    const [first] = store.getState().model.nodes[store.getState().model.rootId]?.children ?? []
    const made = store
      .getState()
      .insert(fragmentOfAst({ type: 'paragraph', content: [text('New')] }), first as string, 0)
    expect(made).not.toBeNull()
    expect(store.getState().selection).toEqual([made as string])
    expect(isDirty(store.getState())).toBe(true)
    sound(store)
    store.getState().undo()
    expect(doc(store)).toEqual(page())
    expect(store.getState().selection).toEqual([])
    store.getState().redo()
    expect(JSON.stringify(doc(store))).toContain('New')
    sound(store)
  })

  test('refuses what can’t go there: a section in a section, content on the page itself', () => {
    const store = open()
    const [first] = store.getState().model.nodes[store.getState().model.rootId]?.children ?? []
    const before = doc(store)
    expect(store.getState().insert(fragmentOfAst(section()), first as string)).toBeNull()
    expect(
      store.getState().insert(fragmentOfAst(heading('Loose')), store.getState().model.rootId),
    ).toBeNull()
    expect(
      store
        .getState()
        .insert(fragmentOfAst(heading('Inside text')), idsOf(store, 'heading')[0] as string),
    ).toBeNull()
    expect(doc(store)).toEqual(before)
    expect(store.getState().past).toHaveLength(0)
  })

  test('moves a node, counting places as they were, and never into itself', () => {
    const store = open()
    const root = store.getState().model.rootId
    const [one, two] = store.getState().model.nodes[root]?.children ?? []
    expect(store.getState().move(two as string, root, 0)).toBe(true)
    expect(store.getState().model.nodes[root]?.children).toEqual([two as string, one as string])
    // Moving down: the index is where it lands among the others as they were before the move.
    store.getState().move(two as string, root, 2)
    expect(store.getState().model.nodes[root]?.children).toEqual([one as string, two as string])
    const [columns] = idsOf(store, 'columns')
    expect(store.getState().move(two as string, columns as string, 0)).toBe(false)
    expect(store.getState().move(two as string, idsOf(store, 'column')[0] as string, 0)).toBe(false)
    // A section into its own descendants.
    expect(isWithin(store.getState().model, columns as string, two as string)).toBe(true)
    sound(store)
    store.getState().undo()
    store.getState().undo()
    expect(doc(store)).toEqual(page())
  })

  test('moves a heading from one column to the other, and back again with undo', () => {
    const store = open()
    const [left, right] = idsOf(store, 'column')
    const [h] = store.getState().model.nodes[left as string]?.children ?? []
    expect(store.getState().move(h as string, right as string, 0)).toBe(true)
    expect(store.getState().model.nodes[h as string]?.parentId).toBe(right as string)
    sound(store)
    store.getState().undo()
    expect(doc(store)).toEqual(page())
  })

  test('duplicates with new ids right after the original, removes a node with all under it', () => {
    const store = open()
    const [columns] = idsOf(store, 'columns')
    const root = store.getState().model.rootId
    const sections = store.getState().model.nodes[root]?.children as string[]
    const made = store.getState().duplicate([sections[1] as string])
    expect(made).toHaveLength(1)
    const after = store.getState().model.nodes[root]?.children as string[]
    expect(after).toHaveLength(3)
    expect(after[2]).toBe(made[0] as string)
    expect(new Set(Object.keys(store.getState().model.nodes)).size).toBe(
      Object.keys(store.getState().model.nodes).length,
    )
    expect(idsOf(store, 'columns')).toHaveLength(2)
    sound(store)
    store.getState().remove([columns as string])
    expect(idsOf(store, 'columns')).toHaveLength(1)
    expect(idsOf(store, 'column')).toHaveLength(2)
    sound(store)
    store.getState().undo()
    store.getState().undo()
    expect(doc(store)).toEqual(page())
  })

  test('deleting several, and a node inside another picked, removes each once', () => {
    const store = open()
    const sections = store.getState().model.nodes[store.getState().model.rootId]
      ?.children as string[]
    const [h] = idsOf(store, 'heading')
    expect(outermost(store.getState().model, [h as string, ...sections])).toEqual(sections)
    store.getState().remove([h as string, ...sections])
    expect(doc(store).content).toEqual([])
    expect(store.getState().selection).toEqual([])
    sound(store)
    store.getState().undo()
    expect(doc(store)).toEqual(page())
    // The page itself can't be deleted.
    store.getState().remove([store.getState().model.rootId])
    expect(doc(store)).toEqual(page())
  })

  test('shift-select adds and takes away; selecting what isn’t there is ignored', () => {
    const store = open()
    const [a, b] = idsOf(store, 'section')
    store.getState().select([a as string])
    store.getState().select([b as string], { add: true })
    expect(store.getState().selection).toEqual([a as string, b as string])
    store.getState().select([a as string], { add: true })
    expect(store.getState().selection).toEqual([b as string])
    store.getState().select(['ghost'])
    expect(store.getState().selection).toEqual([])
    expect(
      pathTo(store.getState().model, idsOf(store, 'column')[0] as string).map(
        (id) => store.getState().model.nodes[id]?.type,
      ),
    ).toEqual(['doc', 'section', 'columns', 'column'])
  })

  test('settings and per-device styles change only what they name, and undo each', () => {
    const store = open()
    const [h] = idsOf(store, 'heading')
    store.getState().setProps(h as string, { level: 3 })
    expect(store.getState().model.nodes[h as string]?.props).toEqual({ level: 3 })
    // A phone's own style leaves desktop alone.
    store.getState().setStyles(h as string, 'phone', { fontSize: 'small' })
    store.getState().setStyles(h as string, 'desktop', { textColor: 'accent' })
    const design = stylesOf(store.getState().model.nodes[h as string] as never)
    expect(resolveDesign(design, 'desktop')).toEqual({ textColor: 'accent' })
    expect(resolveDesign(design, 'phone')).toEqual({ textColor: 'accent', fontSize: 'small' })
    // A value the site wouldn't draw is refused.
    store.getState().setStyles(h as string, 'phone', { fontSize: 'enormous' })
    expect(
      resolveDesign(stylesOf(store.getState().model.nodes[h as string] as never), 'phone').fontSize,
    ).toBe('small')
    // Taking the phone's style away goes back to what it inherits; the last style leaves no design at all.
    store.getState().setStyles(h as string, 'phone', { fontSize: undefined })
    store.getState().setStyles(h as string, 'desktop', { textColor: undefined })
    expect(store.getState().model.nodes[h as string]?.styles).toBeUndefined()
    store.getState().undo()
    expect(store.getState().model.nodes[h as string]?.styles).toBeDefined()
    sound(store)
  })
})

describe('undo and redo', () => {
  test('typing or dragging in one place is one step; a pause or another setting starts a new one', async () => {
    const store = open()
    const [h] = idsOf(store, 'heading')
    for (const level of [3, 4, 5, 6]) store.getState().setProps(h as string, { level })
    expect(store.getState().past).toHaveLength(1)
    store.getState().setProps(h as string, { align: 'center' })
    expect(store.getState().past).toHaveLength(2)
    // One undo takes back all four level changes, in the right order.
    store.getState().undo()
    store.getState().undo()
    expect(store.getState().model.nodes[h as string]?.props).toEqual({ level: 2 })
    store.getState().redo()
    store.getState().redo()
    expect(store.getState().model.nodes[h as string]?.props).toEqual({ level: 6, align: 'center' })
    await new Promise((resolve) => setTimeout(resolve, GROUP_MS + 50))
    store.getState().setProps(h as string, { align: 'end' })
    expect(store.getState().past).toHaveLength(3)
  })

  test('remembers 100 steps, no more, and a new change after undo clears what could be redone', () => {
    const store = open()
    const [h] = idsOf(store, 'heading')
    for (let n = 0; n < MAX_STEPS + 20; n += 1) {
      store.getState().change('Change', (model) => {
        const node = model.nodes[h as string]
        if (node) node.props[`k${n}`] = n
      })
    }
    expect(store.getState().past).toHaveLength(MAX_STEPS)
    for (let n = 0; n < MAX_STEPS; n += 1) store.getState().undo()
    expect(store.getState().past).toHaveLength(0)
    expect(store.getState().future).toHaveLength(MAX_STEPS)
    store.getState().redo()
    store.getState().change('Other', (model) => {
      const node = model.nodes[h as string]
      if (node) node.props['other'] = true
    })
    expect(store.getState().future).toHaveLength(0)
    sound(store)
  })

  test('undo and redo with nothing to do change nothing; a change that changes nothing isn’t a step', () => {
    const store = open()
    store.getState().undo()
    store.getState().redo()
    expect(store.getState().past).toHaveLength(0)
    expect(store.getState().change('Nothing', () => {})).toBe(false)
    expect(store.getState().version).toBe(0)
  })

  test('saving marks the page clean until the next change, and loading starts over', () => {
    const store = open()
    const [spacer] = idsOf(store, 'spacer')
    store.getState().remove([spacer as string])
    expect(isDirty(store.getState())).toBe(true)
    store.getState().markSaved()
    expect(isDirty(store.getState())).toBe(false)
    store.getState().undo()
    expect(isDirty(store.getState())).toBe(true)
    store.getState().load(page())
    expect(isDirty(store.getState())).toBe(false)
    expect(store.getState().past).toHaveLength(0)
    expect(doc(store)).toEqual(page())
  })

  test('devices and zoom are kept apart from the page, and zoom stays in range', () => {
    const store = open()
    store.getState().setDevice('phone')
    store.getState().setZoom(9)
    expect(store.getState().device).toBe('phone')
    expect(store.getState().zoom).toBe(2)
    store.getState().setZoom(0)
    expect(store.getState().zoom).toBe(0.25)
    expect(store.getState().past).toHaveLength(0)
  })
})

describe('a large page', () => {
  test('changing one node leaves every other node object untouched, so only it redraws', () => {
    const big: AstDoc = {
      type: 'doc',
      content: Array.from({ length: 100 }, (_, n) => section(heading(`H${n}`), { type: 'spacer' })),
    }
    const store = createEditorStore(big)
    const before = store.getState().model.nodes
    const [h] = Object.values(before).filter((node) => node.type === 'heading')
    store.getState().setProps((h as { id: string }).id, { level: 4 })
    const after = store.getState().model.nodes
    let same = 0
    for (const [id, node] of Object.entries(before)) if (after[id] === node) same += 1
    expect(same).toBe(Object.keys(before).length - 1)
    const started = performance.now()
    for (let n = 0; n < 200; n += 1)
      store.getState().setProps((h as { id: string }).id, { level: (n % 5) + 1 })
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('editing text on the canvas', () => {
  const words = (store: ReturnType<typeof open>, id: string) =>
    store.getState().model.nodes[id]?.rich
  const firstHeading = (store: ReturnType<typeof open>) => idsOf(store, 'heading')[0] as string

  test('typing in one block is one step however long, and undo puts the old words back', () => {
    const store = open()
    const h = firstHeading(store)
    store.getState().startEditing(h)
    expect(store.getState().editing).toEqual({ id: h, caret: 'end' })
    expect(store.getState().selection).toEqual([h])
    for (const typed of ['O', 'On', 'One t', 'One two']) store.getState().setRich(h, [text(typed)])
    expect(store.getState().past).toHaveLength(1)
    expect(words(store, h)).toEqual([text('One two')])
    store.getState().undo()
    expect(words(store, h)).toEqual([text('One')])
    expect(store.getState().editing).toBeNull()
    store.getState().redo()
    expect(words(store, h)).toEqual([text('One two')])
    sound(store)
  })

  test('words typed away leave an empty block, which stores no content', () => {
    const store = open()
    const h = firstHeading(store)
    store.getState().setRich(h, [])
    expect(words(store, h)).toBeUndefined()
    // Words can't be put in something that holds elements.
    const section = idsOf(store, 'section')[0] as string
    store.getState().setRich(section, [text('no')])
    expect(store.getState().model.nodes[section]?.rich).toBeUndefined()
  })

  test('splitting at the caret keeps the first words, makes a paragraph of the rest, and types in it', () => {
    const store = open()
    const h = firstHeading(store)
    store.getState().split(h, [text('On')], [text('e'), { type: 'hardBreak' }, text('more')])
    const root = store.getState().model.rootId
    const section = store.getState().model.nodes[root]?.children[0] as string
    const kids = store.getState().model.nodes[section]?.children ?? []
    expect(kids.map((id) => store.getState().model.nodes[id]?.type)).toEqual([
      'heading',
      'paragraph',
      'spacer',
    ])
    expect(words(store, h)).toEqual([text('On')])
    const made = kids[1] as string
    expect(words(store, made)).toEqual([text('e'), { type: 'hardBreak' }, text('more')])
    expect(store.getState().editing).toEqual({ id: made, caret: 'start' })
    expect(store.getState().selection).toEqual([made])
    // One undo takes back both the split text and the new paragraph.
    store.getState().undo()
    expect(doc(store)).toEqual(page())
    sound(store)
  })

  test('splitting at the very end makes an empty paragraph', () => {
    const store = open()
    const h = firstHeading(store)
    store.getState().split(h, [text('One')], [])
    const made = store.getState().editing?.id as string
    expect(store.getState().model.nodes[made]?.type).toBe('paragraph')
    expect(words(store, made)).toBeUndefined()
  })

  test('a paragraph becomes a list and back, keeping its words', () => {
    const store = createEditorStore({
      type: 'doc',
      content: [
        {
          type: 'section',
          content: [{ type: 'paragraph', content: [text('A'), { type: 'hardBreak' }, text('B')] }],
        },
      ],
    })
    const p = idsOf(store, 'paragraph')[0] as string
    store.getState().convertText(p, 'bulletList')
    expect(store.getState().model.nodes[p]?.type).toBe('bulletList')
    expect(doc(store).content[0]?.content?.[0]).toEqual({
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [{ type: 'paragraph', content: [text('A'), { type: 'hardBreak' }, text('B')] }],
        },
      ],
    })
    store.getState().convertText(p, 'orderedList')
    expect(store.getState().model.nodes[p]?.type).toBe('orderedList')
    store.getState().convertText(p, 'paragraph')
    expect(doc(store).content[0]?.content?.[0]).toEqual({
      type: 'paragraph',
      content: [text('A'), { type: 'hardBreak' }, text('B')],
    })
    // The same kind again, or a kind that can't be converted, changes nothing.
    const steps = store.getState().past.length
    store.getState().convertText(p, 'paragraph')
    expect(store.getState().past).toHaveLength(steps)
    sound(store)
  })

  test('a heading becomes a paragraph, losing its level, and a list item joins as lines', () => {
    const store = open()
    const h = firstHeading(store)
    store.getState().convertText(h, 'paragraph')
    expect(store.getState().model.nodes[h]?.props).toEqual({})
    const list = createEditorStore({
      type: 'doc',
      content: [
        {
          type: 'section',
          content: [
            {
              type: 'bulletList',
              content: [
                { type: 'listItem', content: [{ type: 'paragraph', content: [text('One')] }] },
                { type: 'listItem', content: [{ type: 'paragraph', content: [text('Two')] }] },
              ],
            },
          ],
        },
      ],
    })
    list.getState().convertText(idsOf(list, 'bulletList')[0] as string, 'paragraph')
    expect(doc(list).content[0]?.content?.[0]).toEqual({
      type: 'paragraph',
      content: [text('One'), { type: 'hardBreak' }, text('Two')],
    })
  })
})

describe('columns, hover styles and effects', () => {
  const row = (store: ReturnType<typeof open>) => idsOf(store, 'columns')[0] as string
  const widths = (store: ReturnType<typeof open>) =>
    store
      .getState()
      .model.nodes[row(store)]?.children.map(
        (id) => store.getState().model.nodes[id]?.props['width'],
      )

  test('more columns add empty ones; fewer fold their content into the last kept, losing nothing', () => {
    const store = open()
    const count = (n: number) => store.getState().model.nodes[row(store)]?.children.length === n
    store.getState().setColumns(row(store), 3)
    expect(count(3)).toBe(true)
    sound(store)
    // The heading in the first column, a paragraph in the third.
    const [first, , third] = store.getState().model.nodes[row(store)]?.children ?? []
    store.getState().change('Add', (model) => {
      const node = model.nodes[third as string]
      if (!node) return
      node.children.push('extra')
      model.nodes['extra'] = {
        id: 'extra',
        type: 'paragraph',
        parentId: third as string,
        children: [],
        props: {},
        rich: [text('Kept')],
      }
    })
    store.getState().setColumns(row(store), 1)
    expect(count(1)).toBe(true)
    const only = store.getState().model.nodes[row(store)]?.children[0] as string
    expect(only).toBe(first as string)
    expect(JSON.stringify(doc(store))).toContain('Kept')
    expect(JSON.stringify(doc(store))).toContain('Left')
    sound(store)
    store.getState().undo()
    expect(count(3)).toBe(true)
    sound(store)
  })

  test('changing the count starts shares over; the same count, or too many or none, changes nothing', () => {
    const store = open()
    const [left] = store.getState().model.nodes[row(store)]?.children ?? []
    store.getState().setProps(left as string, { width: 30 })
    const steps = store.getState().past.length
    store.getState().setColumns(row(store), 2)
    store.getState().setColumns(row(store), 0)
    store.getState().setColumns(row(store), 7)
    expect(store.getState().past).toHaveLength(steps)
    store.getState().setColumns(row(store), 3)
    expect(widths(store)).toEqual([undefined, undefined, undefined])
    // Only a row of columns can have columns.
    store.getState().setColumns(idsOf(store, 'section')[1] as string, 4)
    sound(store)
  })

  test('hover styles are their own, limited to colours, opacity and shadow, and undo', () => {
    const store = open()
    const h = idsOf(store, 'heading')[0] as string
    store.getState().setHover(h, { background: '#FF0000', opacity: '80', paddingTop: '9px' })
    expect(store.getState().model.nodes[h]?.styles).toEqual({
      whenHovered: { background: '#ff0000', opacity: '80' },
    })
    store.getState().setHover(h, { background: undefined, opacity: undefined })
    expect(store.getState().model.nodes[h]?.styles).toBeUndefined()
    store.getState().undo()
    expect(store.getState().model.nodes[h]?.styles).toBeDefined()
  })

  test('an animation and a hover effect are set and taken away on their own', () => {
    const store = open()
    const h = idsOf(store, 'heading')[0] as string
    store.getState().setEffect(h, { animation: 'rise' })
    store.getState().setEffect(h, { hover: 'lift' })
    expect(store.getState().model.nodes[h]?.styles).toEqual({ animation: 'rise', hover: 'lift' })
    store.getState().setEffect(h, { animation: undefined })
    expect(store.getState().model.nodes[h]?.styles).toEqual({ hover: 'lift' })
    store.getState().setEffect(h, { hover: undefined })
    expect(store.getState().model.nodes[h]?.styles).toBeUndefined()
  })
})
