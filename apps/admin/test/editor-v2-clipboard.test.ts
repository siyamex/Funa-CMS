import { beforeEach, describe, expect, test } from 'bun:test'
import { type AstDoc, problemsOf, toAstDoc } from '@funa-cms/shared'
import { CLIPBOARD_KEY, parseClipboard } from '../src/builder/clipboard'
import { copySelection, pasteClipboard } from '../src/editor-v2/shortcuts'
import { createEditorStore } from '../src/editor-v2/store'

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

const pageA = (): AstDoc => ({
  type: 'doc',
  content: [section(heading('Alpha'), { type: 'spacer' }), section(heading('Beta'))],
})
const pageB = (): AstDoc => ({ type: 'doc', content: [section(heading('Other'))] })

const idsOf = (store: ReturnType<typeof createEditorStore>, type: string) =>
  Object.values(store.getState().model.nodes)
    .filter((node) => node.type === type)
    .map((node) => node.id)

beforeEach(() => localStorage.clear())

describe('copying and pasting elements between pages', () => {
  test('a paste with nothing copied does nothing', () => {
    // Other tests in the run may have copied something, which is also kept in memory: empty it.
    localStorage.setItem(CLIPBOARD_KEY, '')
    const store = createEditorStore(pageB())
    expect(pasteClipboard(store)).toBe(false)
    expect(toAstDoc(store.getState().model)).toEqual(pageB())
  })

  test('what is copied on one page pastes on another, with its own ids', () => {
    const from = createEditorStore(pageA())
    from.getState().select([idsOf(from, 'section')[0] as string])
    expect(copySelection(from)).toBe(true)

    const to = createEditorStore(pageB())
    const before = Object.keys(to.getState().model.nodes)
    expect(pasteClipboard(to)).toBe(true)
    const doc = toAstDoc(to.getState().model)
    expect(doc.content).toHaveLength(2)
    expect(JSON.stringify(doc.content[1])).toContain('Alpha')
    expect(problemsOf(to.getState().model)).toEqual([])
    // None of the pasted elements shares an id with the page they came from or with the new page's own.
    const added = Object.keys(to.getState().model.nodes).filter((id) => !before.includes(id))
    expect(added.length).toBeGreaterThan(2)
    expect(to.getState().selection).toHaveLength(1)
  })

  test('pasting goes after the selection, and one undo takes it away', () => {
    const from = createEditorStore(pageA())
    from.getState().select([idsOf(from, 'spacer')[0] as string])
    copySelection(from)
    const to = createEditorStore(pageB())
    const [heading0] = idsOf(to, 'heading')
    to.getState().select([heading0 as string])
    expect(pasteClipboard(to)).toBe(true)
    expect(idsOf(to, 'spacer')).toHaveLength(1)
    to.getState().undo()
    expect(toAstDoc(to.getState().model)).toEqual(pageB())
  })

  test('copying with nothing selected copies nothing', () => {
    const store = createEditorStore(pageA())
    store.getState().select([])
    expect(copySelection(store)).toBe(false)
  })

  test('a stale or tampered entry pastes nothing', () => {
    expect(parseClipboard('not json')).toBeNull()
    expect(parseClipboard(JSON.stringify({ version: 9, nodes: [{ type: 'spacer' }] }))).toBeNull()
    expect(parseClipboard(JSON.stringify({ version: 1, nodes: [{ type: 'script' }] }))).toBeNull()
    expect(parseClipboard(JSON.stringify({ version: 1, nodes: [] }))).toBeNull()
    localStorage.setItem(CLIPBOARD_KEY, '{"version":1,"nodes":[{"type":"page"}]}')
    const store = createEditorStore(pageB())
    expect(pasteClipboard(store)).toBe(false)
  })
})
