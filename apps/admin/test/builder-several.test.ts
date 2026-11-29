import { describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import { settingsKey } from '../src/builder/canvas'
import { parseClipboard } from '../src/builder/clipboard'
import {
  addElement,
  duplicateMany,
  idOf,
  nodeAt,
  nodesOf,
  outermostPaths,
  pasteNodes,
  pathOf,
  removeMany,
} from '../src/builder/model'
import { designFor, sharedProperties, stylableProperties } from '../src/builder/style-panel'

/**
 * Several elements at once, pasting, and the Style tab's rules, as plain functions. The UI tests in
 * builder-style.test.tsx go through the same, as people use them.
 */

const text = (value: string): AstNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
})
const section = (...content: AstNode[]): AstNode => ({ type: 'section', content })
const column = (...content: AstNode[]): AstNode => ({ type: 'column', content })
const columns = (...content: AstNode[]): AstNode => ({ type: 'columns', content })
const page = (...content: AstNode[]): AstDoc => ({ type: 'doc', content })

function shape(node: AstDoc | AstNode): unknown {
  if (node.type === 'paragraph') return node.content?.[0]?.text ?? ''
  if (node.type === 'button') return `[${String(node.attrs?.['label'])}]`
  if (node.type === 'doc') return (node.content ?? []).map(shape)
  return { [node.type]: (node.content ?? []).map(shape) }
}

const idAt = (doc: AstDoc, path: number[]) => idOf(nodeAt(doc, path) as AstNode)

describe('several elements at once', () => {
  const doc = page(
    section(text('A'), columns(column(text('B')), column(text('C')))),
    section(text('D')),
  )

  test('are taken outermost first, in page order, without repeats or what’s inside another', () => {
    const ids = [idAt(doc, [1, 0]), idAt(doc, [0, 1, 0, 0]), idAt(doc, [0, 1]), idAt(doc, [1, 0])]
    expect(outermostPaths(doc, ids)).toEqual([
      [0, 1],
      [1, 0],
    ])
    expect(outermostPaths(doc, ['gone', 'doc'])).toEqual([])
    expect(nodesOf(doc, ids).map(shape)).toEqual([
      { columns: [{ column: ['B'] }, { column: ['C'] }] },
      'D',
    ])
  })

  test('are deleted together, whatever order they were picked in', () => {
    const ids = [idAt(doc, [1, 0]), idAt(doc, [0, 0]), idAt(doc, [0, 1, 1, 0])]
    expect(shape(removeMany(doc, ids))).toEqual([
      { section: [{ columns: [{ column: ['B'] }, { column: [] }] }] },
      { section: [] },
    ])
  })

  test('are duplicated, each just after itself, the copies in page order', () => {
    const ids = [idAt(doc, [1, 0]), idAt(doc, [0, 0])]
    const done = duplicateMany(doc, ids)
    expect(shape(done.doc)).toEqual([
      { section: ['A', 'A', { columns: [{ column: ['B'] }, { column: ['C'] }] }] },
      { section: ['D', 'D'] },
    ])
    // The copies are new nodes, where the copies landed, not the originals.
    expect(done.copies.map((copy) => pathOf(done.doc, idOf(copy)))).toEqual([
      [0, 1],
      [1, 1],
    ])
  })
})

describe('pasting', () => {
  const doc = page(section(text('A'), text('B')))

  test('goes after what’s picked, one after another, as new copies', () => {
    const copied = [text('X'), text('Y')]
    const done = pasteNodes(doc, [0, 0], copied)
    expect(shape(done.doc)).toEqual([{ section: ['A', 'X', 'Y', 'B'] }])
    expect(done.pasted.map((node) => pathOf(done.doc, idOf(node)))).toEqual([
      [0, 1],
      [0, 2],
    ])
    // Pasting the same twice makes two of each, never the same node twice.
    const again = pasteNodes(done.doc, [0, 2], copied)
    expect(new Set(again.pasted.map(idOf)).size).toBe(2)
    expect(again.pasted.map(idOf)).not.toContain(idOf(done.pasted[0] as AstNode))
  })

  test('with nothing picked, at the end of the page, in a section of its own', () => {
    expect(shape(pasteNodes(doc, null, [text('X')]).doc)).toEqual([
      { section: ['A', 'B'] },
      { section: ['X'] },
    ])
    expect(shape(pasteNodes(doc, null, [section(text('S'))]).doc)).toEqual([
      { section: ['A', 'B'] },
      { section: ['S'] },
    ])
  })

  test('a column or a button away from a row of them gets a row of its own', () => {
    const button: AstNode = { type: 'button', attrs: { label: 'Go' } }
    expect(shape(pasteNodes(doc, [0, 0], [column(text('C')), button]).doc)).toEqual([
      {
        section: ['A', { columns: [{ column: ['C'] }] }, { buttons: ['[Go]'] }, 'B'],
      },
    ])
    // Onto the page itself, the same, inside a new section: never a column straight in a section.
    expect(shape(addElement(page(), null, column(text('C'))).doc)).toEqual([
      { section: [{ columns: [{ column: ['C'] }] }] },
    ])
    // Next to a column, a column is just another column.
    const row = page(section(columns(column(text('1')))))
    expect(shape(pasteNodes(row, [0, 0, 0], [column(text('2'))]).doc)).toEqual([
      { section: [{ columns: [{ column: ['1'] }, { column: ['2'] }] }] },
    ])
  })
})

describe('the clipboard', () => {
  const entry = (nodes: unknown, version: unknown = 1) => JSON.stringify({ version, nodes })

  test('gives back the builder’s own elements', () => {
    expect(parseClipboard(entry([text('A'), section(text('B'))]))?.map(shape)).toEqual([
      'A',
      { section: ['B'] },
    ])
  })

  test('refuses anything else, rather than pasting something broken', () => {
    for (const bad of [
      null,
      '',
      'not json',
      'null',
      '[]',
      entry([]),
      entry([text('A')], 2),
      entry('x'),
      entry([{ type: 'listItem', content: [text('A')] }]),
      entry([{ type: 'text', text: 'loose' }]),
      entry([{ type: 'paragraph', content: [{ type: 'text', text: '' }] }]),
      entry([{ type: 'paragraph', extra: true }]),
      entry([{ type: '<script>' }]),
      `{"version":1,"nodes":[${'{"type":"paragraph"},'.repeat(200_000)}{"type":"paragraph"}]}`,
    ]) {
      expect(parseClipboard(bad)).toBeNull()
    }
  })
})

describe('what can be styled', () => {
  test('each kind of element takes the styles it can show', () => {
    expect(stylableProperties('spacer')).toEqual([])
    expect(stylableProperties('section')).not.toContain('background')
    expect(stylableProperties('section')).not.toContain('maxWidth')
    expect(stylableProperties('image')).not.toContain('fontSize')
    expect(stylableProperties('image')).toContain('radius')
    expect(stylableProperties('paragraph')).toContain('maxWidth')
    expect(sharedProperties(['paragraph', 'image'])).not.toContain('textColor')
    expect(sharedProperties(['paragraph', 'image'])).toContain('shadow')
  })

  test('a pasted style keeps only what the element can show, and where it’s hidden', () => {
    const design = {
      base: { fontSize: 'huge', radius: 'large' },
      phone: { fontSize: 'large' },
      hidden: ['phone' as const],
    }
    expect(designFor('image', design)).toEqual({ base: { radius: 'large' }, hidden: ['phone'] })
    expect(designFor('paragraph', design)).toEqual(design)
    expect(designFor('spacer', { base: { radius: 'large' } })).toBeUndefined()
    expect(designFor('paragraph', null)).toBeUndefined()
  })
})

describe('a block being typed in', () => {
  test('starts again only when its settings really change', () => {
    // The text editor fills in what it knows with null; that's no change.
    expect(settingsKey({ level: 2, align: null, design: null })).toBe(settingsKey({ level: 2 }))
    expect(settingsKey({ b: 1, a: 2 })).toBe(settingsKey({ a: 2, b: 1 }))
    expect(settingsKey({ design: { base: { fontSize: 'huge' } } })).not.toBe(
      settingsKey({ design: { base: { fontSize: 'large' } } }),
    )
    expect(settingsKey(undefined)).toBe('{}')
  })
})
