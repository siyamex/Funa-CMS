import type { PageModel } from '@funa-cms/shared'
import { isSectionLevel } from '../builder/model'
import { canPlace, isWithin, pathTo } from './ops'

/**
 * Where something dragged would land. Given the pointer's place on the page and what's being dragged,
 * it names the parent and position it would take, and what to draw there: a line between two
 * elements, or a dashed box around an empty one that can hold it. Pure, so it can be tested with
 * made-up rectangles; the canvas gives it the real ones.
 */

export interface Rect {
  top: number
  left: number
  width: number
  height: number
}

/** What the canvas knows about the page's layout: where elements are, and what's under a point. */
export interface Geometry {
  rectOf: (id: string) => Rect | null
  /** Every element under a point, the innermost first. */
  stackAt: (x: number, y: number) => string[]
  /** Whether the page reads right to left, which reverses the order of side-by-side things. */
  rtl?: boolean
}

export type Payload = { kind: 'new'; type: string } | { kind: 'move'; id: string }

export interface Drop {
  parentId: string
  /** The place among the parent's children as they are now, before anything moves. */
  index: number
  indicator: { shape: 'line' | 'box'; rect: Rect }
}

/** Parents whose children sit side by side rather than one below another. */
const SIDE_BY_SIDE = new Set(['columns', 'buttons', 'gallery'])
/** How thick the insertion line is drawn. */
const LINE = 3

const bottom = (rect: Rect) => rect.top + rect.height
const right = (rect: Rect) => rect.left + rect.width

/** The line before (or after) a child of a parent, across its width or along its height. */
function lineAt(rect: Rect, after: boolean, horizontal: boolean, rtl: boolean): Rect {
  if (horizontal) {
    const atEnd = rtl ? !after : after
    const x = atEnd ? right(rect) : rect.left
    return { top: rect.top, left: x - LINE / 2, width: LINE, height: rect.height }
  }
  const y = after ? bottom(rect) : rect.top
  return { top: y - LINE / 2, left: rect.left, width: rect.width, height: LINE }
}

export function dropTarget(
  model: PageModel,
  geometry: Geometry,
  point: { x: number; y: number },
  payload: Payload,
): Drop | null {
  const dragged = payload.kind === 'move' ? payload.id : null
  const type = payload.kind === 'new' ? payload.type : (model.nodes[payload.id]?.type ?? '')
  if (!type) return null
  const rtl = geometry.rtl ?? false
  const accepts = (parentId: string) =>
    canPlace(model, parentId, type) && !(dragged && isWithin(model, parentId, dragged))

  // What's under the pointer, without the thing being dragged, which is "under" it everywhere.
  const stack = geometry
    .stackAt(point.x, point.y)
    .filter(
      (id) => model.nodes[id] && id !== model.rootId && !(dragged && isWithin(model, id, dragged)),
    )

  const root = model.nodes[model.rootId]
  if (!root) return null
  const sectionRects = root.children.flatMap((id) => {
    const rect = geometry.rectOf(id)
    return rect ? [{ id, rect }] : []
  })

  // Sections only go between sections, whatever is under the pointer.
  if (isSectionLevel(type)) {
    if (!accepts(model.rootId)) return null
    const top = stack.map((id) => pathTo(model, id)[1]).find((id): id is string => !!id)
    const found = top ? sectionRects.find((section) => section.id === top) : undefined
    if (found) {
      const after = point.y > found.rect.top + found.rect.height / 2
      return {
        parentId: model.rootId,
        index: root.children.indexOf(found.id) + (after ? 1 : 0),
        indicator: { shape: 'line', rect: lineAt(found.rect, after, false, rtl) },
      }
    }
    // Past the ends of the page: before the first section or after the last.
    const first = sectionRects[0]
    const last = sectionRects.at(-1)
    if (!first || !last) return null
    return point.y < first.rect.top
      ? {
          parentId: model.rootId,
          index: 0,
          indicator: { shape: 'line', rect: lineAt(first.rect, false, false, rtl) },
        }
      : {
          parentId: model.rootId,
          index: root.children.length,
          indicator: { shape: 'line', rect: lineAt(last.rect, true, false, rtl) },
        }
  }

  for (const id of stack) {
    const node = model.nodes[id]
    if (!node) continue

    // Over something that can hold it: it goes among that thing's children.
    if (accepts(id)) {
      const horizontal = SIDE_BY_SIDE.has(node.type)
      const placed = node.children.flatMap((child, index) => {
        const rect = child === dragged ? null : geometry.rectOf(child)
        return rect ? [{ child, index, rect }] : []
      })
      const own = geometry.rectOf(id)
      if (placed.length === 0) {
        return own
          ? { parentId: id, index: node.children.length, indicator: { shape: 'box', rect: own } }
          : null
      }
      const before = (rect: Rect) =>
        horizontal
          ? rtl
            ? point.x > rect.left + rect.width / 2
            : point.x < rect.left + rect.width / 2
          : point.y < rect.top + rect.height / 2
      const next = placed.find((entry) => before(entry.rect))
      if (next) {
        return {
          parentId: id,
          index: next.index,
          indicator: { shape: 'line', rect: lineAt(next.rect, false, horizontal, rtl) },
        }
      }
      const last = placed[placed.length - 1] as (typeof placed)[number]
      return {
        parentId: id,
        index: last.index + 1,
        indicator: { shape: 'line', rect: lineAt(last.rect, true, horizontal, rtl) },
      }
    }

    // Over something that can't: beside it, in its parent, if the parent can hold it.
    const parentId = node.parentId
    const rect = geometry.rectOf(id)
    if (!parentId || !rect || !accepts(parentId)) continue
    const parent = model.nodes[parentId]
    const horizontal = parent ? SIDE_BY_SIDE.has(parent.type) : false
    const mid = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2
    const coordinate = horizontal ? point.x : point.y
    const after = horizontal && rtl ? coordinate < mid : coordinate > mid
    const siblings = parent?.children ?? []
    return {
      parentId,
      index: siblings.indexOf(id) + (after ? 1 : 0),
      indicator: { shape: 'line', rect: lineAt(rect, after, horizontal, rtl) },
    }
  }
  return null
}
