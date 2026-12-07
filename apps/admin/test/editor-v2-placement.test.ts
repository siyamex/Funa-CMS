import { describe, expect, test } from 'bun:test'
import { type AstDoc, problemsOf, toAstDoc } from '@funa-cms/shared'
import { addElement, placeFor } from '../src/editor-v2/placement'
import { createEditorStore } from '../src/editor-v2/store'

const text = (value: string) => ({ type: 'text', text: value })
const heading = (value: string) => ({
  type: 'heading',
  attrs: { level: 2 },
  content: [text(value)],
})
const section = (name: string, ...content: AstDoc['content']) => ({
  type: 'section',
  attrs: { name },
  content,
})
const columns = () => ({
  type: 'columns',
  content: [
    { type: 'column', content: [heading('Left')] },
    { type: 'column', content: [] },
  ],
})
const open = (content: AstDoc['content']) => createEditorStore({ type: 'doc', content })
const find = (store: ReturnType<typeof open>, type: string, n = 0) =>
  Object.values(store.getState().model.nodes).filter((node) => node.type === type)[n]?.id as string
const add = (
  store: ReturnType<typeof open>,
  selected: string | null,
  node: AstDoc['content'][number],
) => {
  let made: string | null = null
  store.getState().change('Add', (model) => {
    made = addElement(model, selected, node)
  })
  expect(problemsOf(store.getState().model)).toEqual([])
  return made
}
const kinds = (store: ReturnType<typeof open>, id: string) =>
  store
    .getState()
    .model.nodes[id]?.children.map((child) => store.getState().model.nodes[child]?.type)

describe('where an added element goes', () => {
  test('into the selected section or column, at its end', () => {
    const store = open([section('a', heading('One'))])
    const s = find(store, 'section')
    expect(placeFor(store.getState().model, s, 'paragraph')).toEqual({ parentId: s, index: 1 })
    const made = add(store, s, { type: 'paragraph', content: [text('Hi')] })
    expect(kinds(store, s)).toEqual(['heading', 'paragraph'])
    expect(made).not.toBeNull()
  })

  test('beside the selected element when that can’t hold it, and up to the nearest that can', () => {
    const store = open([section('a', heading('One'), columns())])
    const h = find(store, 'heading', 0)
    add(store, h, { type: 'paragraph', content: [text('After the heading')] })
    const s = find(store, 'section')
    expect(kinds(store, s)).toEqual(['heading', 'paragraph', 'columns'])
    // A column can't sit in a column: beside the columns, in the section.
    const column = find(store, 'column', 0)
    add(store, column, { type: 'columns', content: [{ type: 'column', content: [] }] })
    expect(kinds(store, s)).toEqual(['heading', 'paragraph', 'columns', 'columns'])
  })

  test('a section goes after the section holding the selection, wherever in it, else at the end', () => {
    const store = open([section('a', columns()), section('b', heading('Two'))])
    const root = store.getState().model.rootId
    const deep = find(store, 'column', 1)
    add(store, deep, section('new'))
    expect(kinds(store, root)).toEqual(['section', 'section', 'section'])
    const names = store
      .getState()
      .model.nodes[root]?.children.map((id) => store.getState().model.nodes[id]?.props['name'])
    expect(names).toEqual(['a', 'new', 'b'])
    add(store, null, section('last'))
    expect(
      store
        .getState()
        .model.nodes[root]?.children.map((id) => store.getState().model.nodes[id]?.props['name'])
        .at(-1),
    ).toBe('last')
  })

  test('nothing selected: the end of the last section; no section yet: one is made, in one step', () => {
    const store = open([section('a'), section('b')])
    add(store, null, { type: 'paragraph', content: [text('x')] })
    const sections = store.getState().model.nodes[store.getState().model.rootId]?.children ?? []
    expect(kinds(store, sections[0] as string)).toEqual([])
    expect(kinds(store, sections[1] as string)).toEqual(['paragraph'])

    const empty = open([])
    const made = add(empty, null, {
      type: 'heading',
      attrs: { level: 1 },
      content: [text('Title')],
    })
    expect(made).not.toBeNull()
    expect(toAstDoc(empty.getState().model).content.map((node) => node.type)).toEqual(['section'])
    expect(empty.getState().past).toHaveLength(1)
    empty.getState().undo()
    expect(toAstDoc(empty.getState().model).content).toEqual([])
  })

  test('what can’t go anywhere goes nowhere: a column on its own, a tab outside tabs', () => {
    const store = open([section('a')])
    const s = find(store, 'section')
    expect(placeFor(store.getState().model, s, 'column')).toBeNull()
    expect(placeFor(store.getState().model, null, 'tab')).toBeNull()
    expect(add(store, s, { type: 'column', content: [] })).toBeNull()
  })
})
