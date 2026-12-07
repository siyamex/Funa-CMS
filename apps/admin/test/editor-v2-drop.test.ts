import { describe, expect, test } from 'bun:test'
import type { AstDoc } from '@funa-cms/shared'
import { dropTarget, type Geometry, type Payload, type Rect } from '../src/editor-v2/drop'
import { pathTo } from '../src/editor-v2/ops'
import { createEditorStore } from '../src/editor-v2/store'

/**
 * Where a drag would land, on a made-up page:
 *
 *   section A  (0–400)      heading (20–60), paragraph (80–120),
 *                           columns (140–340): left column (0–400) with a heading (150–180),
 *                                              right column (400–800) empty
 *   section B  (400–600)    one paragraph (420–460)
 */
const text = (value: string) => ({ type: 'text', text: value })
const doc: AstDoc = {
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: { name: 'A' },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('H')] },
        { type: 'paragraph', content: [text('P')] },
        {
          type: 'columns',
          content: [
            {
              type: 'column',
              content: [{ type: 'heading', attrs: { level: 3 }, content: [text('In column')] }],
            },
            { type: 'column', content: [] },
          ],
        },
      ],
    },
    {
      type: 'section',
      attrs: { name: 'B' },
      content: [{ type: 'paragraph', content: [text('Q')] }],
    },
  ],
}

const store = createEditorStore(doc)
const model = store.getState().model
const [sectionA, sectionB] = model.nodes[model.rootId]?.children ?? []
const [headingA, paragraphA, columns] = model.nodes[sectionA as string]?.children ?? []
const [left, right] = model.nodes[columns as string]?.children ?? []
const headingInLeft = model.nodes[left as string]?.children[0] as string
const paragraphB = model.nodes[sectionB as string]?.children[0] as string

const RECTS: Record<string, Rect> = {
  [sectionA as string]: { top: 0, left: 0, width: 800, height: 400 },
  [headingA as string]: { top: 20, left: 0, width: 800, height: 40 },
  [paragraphA as string]: { top: 80, left: 0, width: 800, height: 40 },
  [columns as string]: { top: 140, left: 0, width: 800, height: 200 },
  [left as string]: { top: 140, left: 0, width: 400, height: 200 },
  [right as string]: { top: 140, left: 400, width: 400, height: 200 },
  [headingInLeft as string]: { top: 150, left: 0, width: 400, height: 30 },
  [sectionB as string]: { top: 400, left: 0, width: 800, height: 200 },
  [paragraphB as string]: { top: 420, left: 0, width: 800, height: 40 },
}
const geometry = (rtl = false): Geometry => ({
  rtl,
  rectOf: (id) => RECTS[id] ?? null,
  // Everything whose rectangle holds the point, the innermost (deepest in the page) first.
  stackAt: (x, y) =>
    Object.entries(RECTS)
      .filter(
        ([, r]) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height,
      )
      .map(([id]) => id)
      .sort((a, b) => pathTo(model, b).length - pathTo(model, a).length),
})
const drop = (x: number, y: number, payload: Payload, rtl = false) =>
  dropTarget(model, geometry(rtl), { x, y }, payload)
const newText: Payload = { kind: 'new', type: 'paragraph' }

describe('dropping in a flow', () => {
  test('over the top half of an element goes before it, over the bottom half after it', () => {
    expect(drop(100, 30, newText)).toMatchObject({ parentId: sectionA, index: 0 })
    expect(drop(100, 55, newText)).toMatchObject({ parentId: sectionA, index: 1 })
    expect(drop(100, 85, newText)).toMatchObject({ parentId: sectionA, index: 1 })
    expect(drop(100, 115, newText)).toMatchObject({ parentId: sectionA, index: 2 })
  })

  test('the line is drawn across the element at the edge it would land on', () => {
    const before = drop(100, 30, newText)
    expect(before?.indicator.shape).toBe('line')
    expect(before?.indicator.rect).toEqual({ top: 20 - 1.5, left: 0, width: 800, height: 3 })
    const after = drop(100, 55, newText)
    expect(after?.indicator.rect).toEqual({ top: 60 - 1.5, left: 0, width: 800, height: 3 })
  })

  test('in the gap between elements, among the section’s children by where the pointer is', () => {
    expect(drop(100, 70, newText)).toMatchObject({ parentId: sectionA, index: 1 })
    // Below the last of them, at the end.
    expect(drop(100, 380, newText)).toMatchObject({ parentId: sectionA, index: 3 })
  })
})

describe('dropping into columns', () => {
  test('into an empty column, shown as a box around it', () => {
    const result = drop(600, 200, newText)
    expect(result).toMatchObject({ parentId: right, index: 0 })
    expect(result?.indicator).toEqual({ shape: 'box', rect: RECTS[right as string] as Rect })
  })

  test('into a full column, before or after what’s in it', () => {
    expect(drop(100, 155, newText)).toMatchObject({ parentId: left, index: 0 })
    expect(drop(100, 178, newText)).toMatchObject({ parentId: left, index: 1 })
  })

  test('a column goes between columns, by the pointer’s side, with an upright line', () => {
    const column: Payload = { kind: 'new', type: 'column' }
    // Over the gap of the columns row itself, not over either column's content: use the row's edge.
    const result = dropTarget(
      model,
      { ...geometry(), stackAt: () => [columns as string] },
      { x: 100, y: 160 },
      column,
    )
    expect(result).toMatchObject({ parentId: columns, index: 0 })
    expect(result?.indicator.rect.width).toBe(3)
    const after = dropTarget(
      model,
      { ...geometry(), stackAt: () => [columns as string] },
      { x: 700, y: 160 },
      column,
    )
    expect(after).toMatchObject({ parentId: columns, index: 2 })
  })

  test('side by side flows the other way in a right-to-left page', () => {
    const column: Payload = { kind: 'new', type: 'column' }
    const only = { ...geometry(true), stackAt: () => [columns as string] }
    expect(dropTarget(model, only, { x: 100, y: 160 }, column)).toMatchObject({
      parentId: columns,
      index: 2,
    })
    expect(dropTarget(model, only, { x: 700, y: 160 }, column)).toMatchObject({
      parentId: columns,
      index: 0,
    })
  })
})

describe('sections', () => {
  test('go only between sections, wherever over a section the pointer is', () => {
    const section: Payload = { kind: 'new', type: 'section' }
    expect(drop(100, 200, section)).toMatchObject({ parentId: model.rootId, index: 0 })
    expect(drop(600, 380, section)).toMatchObject({ parentId: model.rootId, index: 1 })
    expect(drop(100, 450, section)).toMatchObject({ parentId: model.rootId, index: 1 })
    expect(drop(100, 590, section)).toMatchObject({ parentId: model.rootId, index: 2 })
  })

  test('past either end of the page, at the start or the end', () => {
    const section: Payload = { kind: 'new', type: 'section' }
    const none = { ...geometry(), stackAt: () => [] as string[] }
    expect(dropTarget(model, none, { x: 100, y: -50 }, section)).toMatchObject({ index: 0 })
    expect(dropTarget(model, none, { x: 100, y: 900 }, section)).toMatchObject({ index: 2 })
  })

  test('other elements aren’t put straight on the page, and are never refused for being over a section', () => {
    expect(drop(100, 450, newText)).toMatchObject({ parentId: sectionB })
  })
})

describe('moving what’s already there', () => {
  test('a heading can move to another section, or into the other column', () => {
    expect(drop(100, 450, { kind: 'move', id: headingA as string })).toMatchObject({
      parentId: sectionB,
    })
    expect(drop(600, 200, { kind: 'move', id: headingA as string })).toMatchObject({
      parentId: right,
      index: 0,
    })
  })

  test('never into itself or what it holds', () => {
    // Dragging the columns over their own empty column: no drop at all.
    expect(drop(600, 200, { kind: 'move', id: columns as string })).not.toMatchObject({
      parentId: right,
    })
    const result = drop(100, 160, { kind: 'move', id: left as string })
    expect(result?.parentId).not.toBe(left)
    // A section dragged over its own children lands between sections, not inside itself.
    expect(drop(100, 90, { kind: 'move', id: sectionA as string })).toMatchObject({
      parentId: model.rootId,
    })
  })

  test('the thing dragged doesn’t count as under the pointer, nor in the gaps', () => {
    // Moving the paragraph over its own place: the heading and the columns decide, not itself.
    const here = drop(100, 100, { kind: 'move', id: paragraphA as string })
    expect(here?.parentId).toBe(sectionA)
    // Its own slot is a valid, if pointless, drop: before the columns after the heading.
    expect([1, 2]).toContain(here?.index as number)
  })
})

describe('what can’t go anywhere', () => {
  test('a tab outside tabs, or a column outside columns, has nowhere to land', () => {
    expect(drop(100, 30, { kind: 'new', type: 'tab' })).toBeNull()
    expect(drop(100, 450, { kind: 'new', type: 'column' })).toBeNull()
  })

  test('over nothing on the page, there is no drop', () => {
    expect(drop(5000, 5000, newText)).toBeNull()
    expect(drop(100, 30, { kind: 'move', id: 'ghost' })).toBeNull()
  })

  test('an element can’t be dropped into text, which holds only words', () => {
    // Over the paragraph's own rectangle: beside it, never inside it.
    expect(drop(100, 100, newText)?.parentId).toBe(sectionA)
    expect(drop(100, 100, newText)?.parentId).not.toBe(paragraphA)
  })
})
