import { describe, expect, test } from 'bun:test'
import { type AstDoc, toAstDoc } from '@funa-cms/shared'
import { canvasShell, changedSections, drawPage, drawSections } from '../src/editor-v2/canvas-html'
import { createEditorStore } from '../src/editor-v2/store'

const text = (value: string) => ({ type: 'text', text: value })
const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] })
const section = (index: number, count: number) => ({
  type: 'section',
  attrs: { width: 'wide' },
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [text(`Section ${index}`)] },
    ...Array.from({ length: count }, (_, at) => paragraph(`Line ${index}.${at}`)),
  ],
})
const pageOf = (sections: number, perSection: number): AstDoc => ({
  type: 'doc',
  content: Array.from({ length: sections }, (_, index) => section(index, perSection)),
})

describe('drawing only what changed', () => {
  test('the sections drawn one by one are the page drawn whole', () => {
    const store = createEditorStore(pageOf(4, 3))
    const { model } = store.getState()
    for (const device of ['desktop', 'tablet', 'phone'] as const) {
      const parts = drawSections(model, device)
      expect(parts?.map((part) => part.html).join('')).toBe(drawPage(model, device).html)
    }
  })

  test('only the section that was edited is found changed', () => {
    const store = createEditorStore(pageOf(4, 3))
    const before = store.getState().model
    const second = before.nodes[before.rootId]?.children[1] as string
    const [heading] = before.nodes[second]?.children ?? []
    store.getState().change('Edit', (model) => {
      const node = model.nodes[heading as string]
      if (node) node.props = { ...node.props, level: 3 }
    })
    const after = store.getState().model
    expect(changedSections(before, after)).toEqual([second])
    const [, redrawn] = drawSections(after, 'desktop', {}, new Set([second])) ?? []
    expect(redrawn?.html).toContain('<h3')
    expect(changedSections(before, before)).toEqual([])
  })

  test('moving or adding a section means drawing the whole page', () => {
    const store = createEditorStore(pageOf(3, 1))
    const before = store.getState().model
    const [first] = before.nodes[before.rootId]?.children ?? []
    store.getState().duplicate([first as string])
    expect(changedSections(before, store.getState().model)).toBeNull()
  })

  test('a page with loose text between sections is drawn whole', () => {
    const doc: AstDoc = { type: 'doc', content: [section(0, 1), paragraph('loose'), section(1, 1)] }
    const { model } = createEditorStore(doc).getState()
    expect(drawSections(model, 'desktop')).toBeNull()
    expect(toAstDoc(model)).toEqual(doc)
  })

  test('on a page of 500 elements an edit draws a small part and is quick', () => {
    // 10 sections of 50 paragraphs, and a heading each: 510 elements.
    const store = createEditorStore(pageOf(10, 50))
    const before = store.getState().model
    expect(
      Object.values(before.nodes).filter((node) => node.type !== 'text').length,
    ).toBeGreaterThan(500)
    const section5 = before.nodes[before.rootId]?.children[5] as string
    const [heading] = before.nodes[section5]?.children ?? []
    store.getState().change('Edit', (model) => {
      const node = model.nodes[heading as string]
      if (node) node.props = { ...node.props, level: 3 }
    })
    const after = store.getState().model
    const changed = changedSections(before, after) as string[]
    expect(changed).toEqual([section5])

    const started = performance.now()
    for (let run = 0; run < 20; run += 1) drawSections(after, 'desktop', {}, new Set(changed))
    const part = (performance.now() - started) / 20
    const wholeStarted = performance.now()
    for (let run = 0; run < 20; run += 1) drawPage(after, 'desktop')
    const whole = (performance.now() - wholeStarted) / 20
    console.log(
      `500 elements: one section ${part.toFixed(2)} ms, whole page ${whole.toFixed(2)} ms`,
    )
    expect(part).toBeLessThan(whole)
    expect(part).toBeLessThan(16)
  })
})

describe('the canvas’s frame', () => {
  test('lets nothing in it run or be sent', () => {
    const shell = canvasShell({ blocksCss: '', rootCss: '', direction: 'ltr', language: 'en' })
    expect(shell).toContain("script-src 'none'")
    expect(shell).toContain("form-action 'none'")
  })
})
