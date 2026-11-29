import { describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import {
  addElement,
  applyDrop,
  COALESCE_MS,
  canContain,
  containerDropId,
  createElement,
  duplicateAt,
  idOf,
  insertAt,
  MAX_HISTORY,
  moveTo,
  nodeAt,
  nudge,
  pathOf,
  record,
  redo,
  removeAt,
  replaceRange,
  setAttrs,
  setColumnCount,
  setColumnWidths,
  startHistory,
  toDesigned,
  undo,
} from '../src/builder/model'

const text = (value: string): AstNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
})
const section = (...content: AstNode[]): AstNode => ({ type: 'section', content })
const column = (...content: AstNode[]): AstNode => ({ type: 'column', content })
const columns = (...content: AstNode[]): AstNode => ({ type: 'columns', content })
const page = (...content: AstNode[]): AstDoc => ({ type: 'doc', content })

/** The words of each block, nested as the page is, to compare layouts at a glance. */
function shape(node: AstDoc | AstNode): unknown {
  if (node.type === 'paragraph') return node.content?.[0]?.text ?? ''
  if (node.type === 'heading') return `# ${node.content?.[0]?.text ?? ''}`
  if (node.type === 'doc') return (node.content ?? []).map(shape)
  return { [node.type]: (node.content ?? []).map(shape) }
}

describe('what can go where', () => {
  test('the page holds sections; sections and columns hold content; rows hold columns', () => {
    expect(canContain('doc', 'section')).toBe(true)
    expect(canContain('doc', 'paragraph')).toBe(false)
    expect(canContain('section', 'columns')).toBe(true)
    expect(canContain('section', 'section')).toBe(false)
    expect(canContain('column', 'columns')).toBe(false)
    expect(canContain('column', 'image')).toBe(true)
    expect(canContain('columns', 'column')).toBe(true)
    expect(canContain('columns', 'paragraph')).toBe(false)
    expect(canContain('buttons', 'button')).toBe(true)
    expect(canContain('gallery', 'image')).toBe(true)
    expect(canContain('gallery', 'paragraph')).toBe(false)
    expect(canContain('paragraph', 'paragraph')).toBe(false)
  })
})

describe('changes', () => {
  test('keep each node’s id, and leave the old page as it was', () => {
    const a = text('A')
    const s = section(a)
    const before = page(s)
    const after = setAttrs(before, [0], { background: 'accent' })
    expect(after).not.toBe(before)
    expect(before.content[0]?.attrs).toBeUndefined()
    expect(idOf(after.content[0] as AstNode)).toBe(idOf(s))
    expect(after.content[0]?.content?.[0]).toBe(a)
    expect(pathOf(after, idOf(a))).toEqual([0, 0])
  })

  test('settings set to nothing are taken away', () => {
    const doc = page({
      type: 'section',
      attrs: { background: 'accent', padding: 'large' },
      content: [],
    })
    expect(setAttrs(doc, [0], { background: undefined }).content[0]?.attrs).toEqual({
      padding: 'large',
    })
    expect(
      setAttrs(doc, [0], { background: null, padding: null }).content[0]?.attrs,
    ).toBeUndefined()
  })

  test('moving along a container works up and down, as lists reorder', () => {
    const doc = page(section(text('A'), text('B'), text('C')))
    expect(shape(moveTo(doc, [0, 0], [0], 2) as AstDoc)).toEqual([{ section: ['B', 'C', 'A'] }])
    expect(shape(moveTo(doc, [0, 2], [0], 0) as AstDoc)).toEqual([{ section: ['C', 'A', 'B'] }])
  })

  test('moving between containers, including one after the node’s own', () => {
    const doc = page(section(text('A')), section(columns(column(text('B')), column())))
    const moved = moveTo(doc, [0, 0], [1, 0, 1], 0) as AstDoc
    expect(shape(moved)).toEqual([
      { section: [] },
      { section: [{ columns: [{ column: ['B'] }, { column: ['A'] }] }] },
    ])
    // A section moving from before the one it goes into leaves that one's place shifted.
    const sections = page(section(text('Gone')), section(text('Kept')))
    expect(moveTo(sections, [0], [1], 0)).toBeNull()
  })

  test('refuses what a container can’t hold, and putting a node inside itself', () => {
    const doc = page(section(columns(column(text('A')))))
    expect(moveTo(doc, [0], [0, 0, 0], 0)).toBeNull()
    expect(moveTo(doc, [0, 0], [0, 0, 0], 0)).toBeNull()
    expect(moveTo(doc, [0, 0, 0, 0], [], 0)).toBeNull()
    expect(insertAt(doc, [0, 0], 0, text('No'))).toBeNull()
  })

  test('replacing a block with what typing made of it keeps its id, and only what fits', () => {
    const a = text('A')
    const doc = page(section(a, text('Z')))
    const next = replaceRange(doc, [0, 0], 1, [text('A1'), text('A2'), section(text('No'))])
    expect(shape(next)).toEqual([{ section: ['A1', 'A2', 'Z'] }])
    expect(idOf(next.content[0]?.content?.[0] as AstNode)).toBe(idOf(a))
    // Typing on, the editor now holds two blocks, and replaces both.
    expect(shape(replaceRange(next, [0, 0], 2, [text('All')]))).toEqual([{ section: ['All', 'Z'] }])
  })

  test('duplicating copies deeply with new ids; nudging stops at the ends', () => {
    const inner = text('A')
    const doc = page(section(columns(column(inner))))
    const done = duplicateAt(doc, [0, 0]) as { doc: AstDoc; copy: AstNode }
    expect(shape(done.doc)).toEqual([
      { section: [{ columns: [{ column: ['A'] }] }, { columns: [{ column: ['A'] }] }] },
    ])
    const copied = nodeAt(done.doc, [0, 1, 0, 0]) as AstNode
    expect(idOf(copied)).not.toBe(idOf(inner))
    expect(nudge(doc, [0], -1)).toBeNull()
    expect(nudge(doc, [0], 1)).toBeNull()
    expect(shape(removeAt(done.doc, [0, 0]))).toEqual([
      { section: [{ columns: [{ column: ['A'] }] }] },
    ])
  })
})

describe('columns', () => {
  test('more columns start with words; fewer keep what was in the ones taken away', () => {
    const doc = page(section(columns(column(text('A')), column(text('B')), column(text('C')))))
    const two = setColumnCount(doc, [0, 0], 2)
    expect(shape(two)).toEqual([
      { section: [{ columns: [{ column: ['A'] }, { column: ['B', 'C'] }] }] },
    ])
    const four = setColumnCount(doc, [0, 0], 4)
    expect(nodeAt(four, [0, 0])?.content).toHaveLength(4)
  })

  test('widths are set together, and equal shares take them away', () => {
    const doc = page(section(columns(column(), column())))
    const set = setColumnWidths(doc, [0, 0], [33, 67])
    expect(nodeAt(set, [0, 0])?.content?.map((each) => each.attrs)).toEqual([
      { width: 33 },
      { width: 67 },
    ])
    const equal = setColumnWidths(set, [0, 0], null)
    expect(nodeAt(equal, [0, 0])?.content?.map((each) => each.attrs)).toEqual([
      undefined,
      undefined,
    ])
    // Changing the count goes back to equal shares too.
    const three = setColumnCount(set, [0, 0], 3)
    expect(nodeAt(three, [0, 0])?.content?.every((each) => each.attrs === undefined)).toBe(true)
  })
})

describe('adding by clicking', () => {
  test('goes after what’s selected, into a selected container, or at the end in a section', () => {
    const doc = page(section(text('A')))
    const after = addElement(doc, [0, 0], text('B'))
    expect(shape(after.doc)).toEqual([{ section: ['A', 'B'] }])
    expect(after.path).toEqual([0, 1])
    // In the middle, too: straight after the selection, not at the end.
    const middle = addElement(page(section(text('A'), text('C'))), [0, 0], text('B'))
    expect(shape(middle.doc)).toEqual([{ section: ['A', 'B', 'C'] }])

    const into = addElement(doc, [0], text('B'))
    expect(shape(into.doc)).toEqual([{ section: ['A', 'B'] }])

    const nothingSelected = addElement(doc, null, text('B'))
    expect(shape(nothingSelected.doc)).toEqual([{ section: ['A'] }, { section: ['B'] }])
    expect(nothingSelected.path).toEqual([1, 0])

    // A row of columns can't go in a column, so it goes in the section around it.
    const nested = page(section(columns(column(text('A')))))
    const row = createElement('columns-2')
    expect(shape(addElement(nested, [0, 0, 0, 0], row).doc)).toEqual([
      {
        section: [
          { columns: [{ column: ['A'] }] },
          {
            columns: [
              { column: ['# A heading', 'A few words about it.'] },
              { column: ['# A heading', 'A few words about it.'] },
            ],
          },
        ],
      },
    ])

    // A section selected and a section added: the new one follows it.
    expect(addElement(doc, [0, 0], createElement('section')).path).toEqual([1])
  })

  test('a page of text becomes one section; an empty one gets a section to start', () => {
    const plain = page(text('A'), text('B'))
    expect(shape(toDesigned(plain))).toEqual([{ section: ['A', 'B'] }])
    const mixed = page(text('A'), section(text('B')), text('C'))
    expect(shape(toDesigned(mixed))).toEqual([
      { section: ['A'] },
      { section: ['B'] },
      { section: ['C'] },
    ])
    expect(toDesigned(page()).content[0]?.type).toBe('section')
    const designed = page(section(text('A')))
    expect(toDesigned(designed)).toBe(designed)
  })
})

describe('dropping', () => {
  test('a dragged block goes before the one it’s over, or into an empty container', () => {
    const b = text('B')
    const empty = column()
    const doc = page(section(text('A'), b), section(columns(column(text('C')), empty)))
    const a = nodeAt(doc, [0, 0]) as AstNode
    const intoEmpty = applyDrop(doc, { id: idOf(a) }, containerDropId(idOf(empty)))
    expect(shape(intoEmpty?.doc as AstDoc)).toEqual([
      { section: ['B'] },
      { section: [{ columns: [{ column: ['C'] }, { column: ['A'] }] }] },
    ])
    expect(intoEmpty?.path).toEqual([1, 0, 1, 0])
    // Over B, its neighbour below: they swap, as a list does.
    expect(
      (shape(applyDrop(doc, { id: idOf(a) }, idOf(b))?.doc as AstDoc) as unknown[])[0],
    ).toEqual({
      section: ['B', 'A'],
    })
    // To the end of its own container.
    const s = nodeAt(doc, [0]) as AstNode
    expect(
      (
        shape(applyDrop(doc, { id: idOf(a) }, containerDropId(idOf(s)))?.doc as AstDoc) as unknown[]
      )[0],
    ).toEqual({
      section: ['B', 'A'],
    })
  })

  test('over a container that can hold it, it goes inside, at the end', () => {
    const target = column(text('C'))
    const doc = page(section(text('A'), columns(target)))
    const a = nodeAt(doc, [0, 0]) as AstNode
    const dropped = applyDrop(doc, { id: idOf(a) }, idOf(target))
    expect(shape(dropped?.doc as AstDoc)).toEqual([
      { section: [{ columns: [{ column: ['C', 'A'] }] }] },
    ])
  })

  test('where the spot can’t hold it, it climbs out and goes beside, before or after', () => {
    const first = section(text('A'))
    const second = section(text('B'))
    const doc = page(first, second)
    const inFirst = nodeAt(doc, [0, 0]) as AstNode
    // The second section, let go over the first section's words: before it, or after it.
    expect(shape(applyDrop(doc, { id: idOf(second) }, idOf(inFirst))?.doc as AstDoc)).toEqual([
      { section: ['B'] },
      { section: ['A'] },
    ])
    expect(shape(applyDrop(doc, { id: idOf(second) }, idOf(inFirst), true)?.doc as AstDoc)).toEqual(
      [{ section: ['A'] }, { section: ['B'] }],
    )
    // The first, over the second's words, on its lower half: after it.
    const inSecond = nodeAt(doc, [1, 0]) as AstNode
    expect(shape(applyDrop(doc, { id: idOf(first) }, idOf(inSecond), true)?.doc as AstDoc)).toEqual(
      [{ section: ['B'] }, { section: ['A'] }],
    )
    // A row of columns over words inside a column: beside the row it's in, never inside it.
    const words = text('In a column')
    const row = columns(column(words))
    const other = columns(column(text('Moved')))
    const nested = page(section(row, other))
    const moved = applyDrop(nested, { id: idOf(other) }, idOf(words))
    expect(shape(moved?.doc as AstDoc)).toEqual([
      {
        section: [{ columns: [{ column: ['Moved'] }] }, { columns: [{ column: ['In a column'] }] }],
      },
    ])
  })

  test('into another container, after when let go on the lower half', () => {
    const a = text('A')
    const b = text('B')
    const doc = page(section(a), section(b))
    expect(shape(applyDrop(doc, { id: idOf(a) }, idOf(b), true)?.doc as AstDoc)).toEqual([
      { section: [] },
      { section: ['B', 'A'] },
    ])
    expect(shape(applyDrop(doc, { id: idOf(a) }, idOf(b), false)?.doc as AstDoc)).toEqual([
      { section: [] },
      { section: ['A', 'B'] },
    ])
  })

  test('refused where nothing can hold it', () => {
    const doc = page(section(text('A')), section(text('B')))
    const first = nodeAt(doc, [0]) as AstNode
    const inner = nodeAt(doc, [1, 0]) as AstNode
    // A section never goes inside a section: over another's space, it goes beside it.
    const second = nodeAt(doc, [1]) as AstNode
    expect(
      shape(
        applyDrop(doc, { id: idOf(first) }, containerDropId(idOf(second)), true)?.doc as AstDoc,
      ),
    ).toEqual([{ section: ['B'] }, { section: ['A'] }])
    // Text can't sit on the page itself.
    expect(applyDrop(doc, { id: idOf(inner) }, containerDropId('doc'))).toBeNull()
  })

  test('from the palette, content dropped on the page gets a section; a section dropped in content goes beside', () => {
    const s = section(text('A'))
    const doc = page(s)
    const fresh = text('New')
    const onPage = applyDrop(doc, { node: fresh }, containerDropId('doc'))
    expect(shape(onPage?.doc as AstDoc)).toEqual([{ section: ['A'] }, { section: ['New'] }])
    expect(onPage?.path).toEqual([1, 0])
    const newSection = createElement('section')
    const beside = applyDrop(doc, { node: newSection }, idOf(nodeAt(doc, [0, 0]) as AstNode))
    expect(beside?.path).toEqual([0])
    expect(beside?.doc.content).toHaveLength(2)
    expect(beside?.doc.content[0]).toBe(newSection)
  })
})

describe('undo and redo', () => {
  test('step back and forward, and a new change drops what was undone', () => {
    const a = page(section(text('A')))
    const b = page(section(text('B')))
    const c = page(section(text('C')))
    let history = record(record(startHistory(a), b, null, 0), c, null, 1)
    history = undo(history)
    expect(history.present).toBe(b)
    history = redo(history)
    expect(history.present).toBe(c)
    history = record(undo(history), a, null, 2)
    expect(history.future).toEqual([])
    expect(redo(history)).toBe(history)
    expect(undo(startHistory(a)).present).toBe(a)
  })

  test('quick changes to one thing are one step; the same thing later, or another, are separate', () => {
    const docs = Array.from({ length: 4 }, (_, index) => page(section(text(String(index)))))
    let history = startHistory(docs[0] as AstDoc)
    history = record(history, docs[1] as AstDoc, 'text:a', 1000)
    history = record(history, docs[2] as AstDoc, 'text:a', 1000 + COALESCE_MS - 1)
    expect(history.past).toHaveLength(1)
    history = record(history, docs[3] as AstDoc, 'text:a', 1000 + 3 * COALESCE_MS)
    expect(history.past).toHaveLength(2)
    history = record(history, docs[0] as AstDoc, 'text:b', 1000 + 3 * COALESCE_MS + 1)
    expect(history.past).toHaveLength(3)
  })

  test('keeps at most a hundred steps', () => {
    let history = startHistory(page())
    for (let step = 0; step < MAX_HISTORY + 20; step += 1)
      history = record(history, page(section(text(String(step)))))
    expect(history.past).toHaveLength(MAX_HISTORY)
  })
})
