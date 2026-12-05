import { describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk/render'
import {
  type AstDoc,
  type AstNode,
  devices,
  problemsOf,
  sitePartSlugs,
  toAstDoc,
  toPageModel,
} from '@funa-cms/shared'
import { sampleArticles, samplePages } from '../../server/src/sample/articles'
import { toDoc } from '../../server/src/sample/sample-content'
import { SECTIONS, TEMPLATES, templateDoc } from '../src/builder/library'
import { createElement, type ElementKind, starterPart } from '../src/builder/model'

/**
 * The new editor's page model, read with real pages: every ready-made section and page template the
 * page builder offers, the starting header, footer and blog templates, every element the builder makes,
 * and the sample articles and pages, written in the text editor. Each must come back from the model
 * exactly as it went in, and draw exactly the same HTML on every device, so a page opened in the new
 * editor looks as it did.
 */

const ELEMENTS = [
  'section',
  'columns-2',
  'columns-3',
  'column',
  'heading',
  'paragraph',
  'list',
  'quote',
  'image',
  'buttons',
  'button',
  'spacer',
  'divider',
  'gallery',
  'video',
  'site-title',
  'menu',
  'copyright',
  'search',
  'recent-posts',
  'post-title',
  'post-meta',
  'post-image',
  'post-content',
  'post-terms',
  'toc',
  'share',
  'related-posts',
  'archive-title',
  'post-grid',
  'pagination',
  'form',
  'tabs',
  'accordion',
  'slider',
  'icon',
  'social',
  'counter',
  'progress',
  'notice',
  'rating',
  'icon-box',
  'map',
  'audio',
  'html',
] as const satisfies readonly ElementKind[]

/** A page holding one element, in a section as the builder places it. */
function pageWith(node: AstNode): AstDoc {
  if (node.type === 'section') return { type: 'doc', content: [node] }
  return {
    type: 'doc',
    content: [{ type: 'section', attrs: { width: 'contained' }, content: [node] }],
  }
}

const REAL_PAGES: [string, AstDoc][] = [
  ...SECTIONS.map((entry): [string, AstDoc] => [`section “${entry.name}”`, pageWith(entry.make())]),
  ...TEMPLATES.map((template): [string, AstDoc] => [
    `template “${template.name}”`,
    templateDoc(template),
  ]),
  ...sitePartSlugs.map((part): [string, AstDoc] => [`starting ${part}`, starterPart(part)]),
  ...ELEMENTS.map((kind): [string, AstDoc] => [`element ${kind}`, pageWith(createElement(kind))]),
  ...sampleArticles.map((article): [string, AstDoc] => [
    `article “${article.title}”`,
    toDoc(article.body) as AstDoc,
  ]),
  ...samplePages.map((page): [string, AstDoc] => [
    `page “${page.title}”`,
    toDoc(page.body) as AstDoc,
  ]),
]

describe('real pages, through the new editor’s model', () => {
  test('there are plenty, of every kind', () => {
    expect(SECTIONS.length).toBeGreaterThan(5)
    expect(REAL_PAGES.length).toBeGreaterThan(70)
  })

  test.each(REAL_PAGES)('%s comes back exactly, and draws the same', (_name, doc) => {
    const model = toPageModel(doc)
    expect(problemsOf(model)).toEqual([])
    const back = toAstDoc(model)
    expect(back).toEqual(doc)
    // The same HTML for the website, and for each device as the editor shows it.
    expect(renderAst(back)).toBe(renderAst(doc))
    for (const device of devices) {
      expect(renderAst(back, { device })).toBe(renderAst(doc, { device }))
    }
  })
})
