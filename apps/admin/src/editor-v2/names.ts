import type { AstNode, PageModel } from '@funa-cms/shared'
import { labelOf } from '../builder/context'

/**
 * What an element is called in the layers, the breadcrumb and the labels on the canvas: the page
 * builder's own words for it, so the two editors name things alike.
 */
export function nameOf(model: PageModel, id: string): string {
  const node = model.nodes[id]
  if (!node) return ''
  const shallow: AstNode = {
    type: node.type,
    attrs: node.props,
    content: node.rich ?? node.children.map((child) => ({ type: model.nodes[child]?.type ?? 'x' })),
  }
  return labelOf(shallow)
}
