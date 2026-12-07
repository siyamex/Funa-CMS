import type { AstNode, PageModel } from '@funa-cms/shared'
import { isSectionLevel } from '../builder/model'
import { canPlace, fragmentOfAst, insertFragment, placeOf } from './ops'

/**
 * Where a new element goes when it's added by clicking rather than dragging: into the selected element
 * if it can hold it, otherwise beside the nearest one above that can have it beside it, and a section
 * after the section that's selected, or at the end. Always somewhere valid, or nowhere at all.
 */
export interface Place {
  parentId: string
  index: number
}

/** The top-level section holding a node, or the node if it is one. */
function sectionOf(model: PageModel, id: string): string | null {
  for (let at: string | null | undefined = id; at; at = model.nodes[at]?.parentId) {
    if (model.nodes[at]?.parentId === model.rootId) return at
  }
  return null
}

export function placeFor(model: PageModel, selected: string | null, type: string): Place | null {
  const root = model.nodes[model.rootId]
  if (!root) return null
  const endOfPage: Place = { parentId: model.rootId, index: root.children.length }

  if (isSectionLevel(type)) {
    const top = selected ? sectionOf(model, selected) : null
    const at = top ? placeOf(model, top) : null
    return at ? { parentId: at.parentId, index: at.index + 1 } : endOfPage
  }

  // Not a section: inside the selected element if it holds this, else beside it or its nearest ancestor.
  let at: string | null = selected
  while (at && at !== model.rootId) {
    if (canPlace(model, at, type)) {
      return { parentId: at, index: model.nodes[at]?.children.length ?? 0 }
    }
    const beside = placeOf(model, at)
    if (beside && canPlace(model, beside.parentId, type)) {
      return { parentId: beside.parentId, index: beside.index + 1 }
    }
    at = model.nodes[at]?.parentId ?? null
  }

  // Nothing selected: the end of the last section.
  for (let index = root.children.length - 1; index >= 0; index -= 1) {
    const id = root.children[index] as string
    if (canPlace(model, id, type))
      return { parentId: id, index: model.nodes[id]?.children.length ?? 0 }
  }
  return null
}

/**
 * Adds an element as one undoable step. On a page with no section to hold it, a section is made too,
 * in the same step, so one undo takes both away. Returns the new element's id.
 */
export function addElement(
  model: PageModel,
  selected: string | null,
  node: AstNode,
): string | null {
  const place = placeFor(model, selected, node.type)
  if (place) return insertFragment(model, fragmentOfAst(node), place.parentId, place.index)
  if (isSectionLevel(node.type)) return null
  const wrapper = insertFragment(
    model,
    fragmentOfAst({ type: 'section', attrs: { width: 'contained' }, content: [] }),
    model.rootId,
  )
  return wrapper ? insertFragment(model, fragmentOfAst(node), wrapper) : null
}
