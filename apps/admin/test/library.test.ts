import { describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk/render'
import { type AstNode, astDocSchema, cleanDesign } from '@funa-cms/shared'
import { SECTIONS, sectionFor, TEMPLATES, templateDoc } from '../src/builder/library'
import { canContain, isContainer } from '../src/builder/model'

/** Every ready-made section and template is a valid page the builder can hold, and the site can draw. */

/** Each node, with the container it sits in. */
function* walk(node: AstNode, parent: string): Generator<[AstNode, string]> {
  yield [node, parent]
  for (const child of node.content ?? []) yield* walk(child, node.type)
}

describe('ready-made sections', () => {
  test.each(SECTIONS.map((entry) => [entry.id, entry] as const))('%s', (_, entry) => {
    const node = entry.make()
    expect(node.type).toBe('section')
    expect(astDocSchema.safeParse({ type: 'doc', content: [node] }).success).toBe(true)
    for (const [child, parent] of walk(node, 'doc')) {
      // Only what the builder places, where it can place it, so all of it can be changed.
      if (parent !== 'doc' && isContainer(parent) && child.type !== 'text') {
        const inText = ['paragraph', 'heading', 'listItem', 'bulletList', 'blockquote'].includes(
          parent,
        )
        if (!inText) expect(canContain(parent, child.type)).toBe(true)
      }
      // Every style is one of the choices: none is quietly dropped.
      const design = child.attrs?.['design']
      if (design !== undefined) expect(cleanDesign(design)).toEqual(design as never)
    }
    expect(renderAst({ type: 'doc', content: [node] })).toContain('<section')
  })

  test('each is made afresh, so adding one twice gives two', () => {
    expect(sectionFor('hero')).not.toBe(sectionFor('hero'))
    expect(sectionFor('nothing')).toBeNull()
  })
})

describe('page templates', () => {
  test.each(TEMPLATES.map((template) => [template.id, template] as const))('%s', (_, template) => {
    const doc = templateDoc(template)
    expect(doc.content).toHaveLength(template.sections.length)
    expect(astDocSchema.safeParse(doc).success).toBe(true)
  })
})
