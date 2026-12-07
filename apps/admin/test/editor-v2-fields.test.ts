import { describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk/render'
import type { AstNode } from '@funa-cms/shared'
import { createElement } from '../src/builder/model'
import { CONTENT_FIELDS, type Field, fieldsFor } from '../src/editor-v2/fields'

/**
 * Every setting on the Content tab must do something: changing it must change what the site draws. A
 * name that's wrong would make a control that looks fine and changes nothing, which is worse than none.
 */

/** A starting element of each kind, as the editor makes it, with what drawing it needs. */
const START: Record<string, () => AstNode> = {
  // The overlay darkens a background picture, so there has to be one.
  section: () => ({
    ...createElement('section'),
    attrs: { backgroundSrc: '/media/bg.png', padding: 'large' },
  }),
  columns: () => createElement('columns-2'),
  // A column is drawn as part of a row.
  column: () => ({
    type: 'column',
    attrs: {},
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
  }),
  heading: () => createElement('heading'),
  paragraph: () => createElement('paragraph'),
  image: () => ({ type: 'image', attrs: { src: '/media/x.png', alt: 'A' } }),
  buttons: () => createElement('buttons'),
  // Without an address a button is drawn as plain text, which has no tab to open.
  button: () => ({
    type: 'button',
    attrs: { label: 'Go', href: '/go', style: 'primary', size: 'medium' },
  }),
  spacer: () => createElement('spacer'),
  gallery: () => ({
    type: 'gallery',
    attrs: { columns: 3 },
    content: [{ type: 'image', attrs: { src: '/media/a.png', alt: 'a' } }],
  }),
  slider: () => ({
    type: 'slider',
    attrs: { aspect: 'wide' },
    content: [{ type: 'image', attrs: { src: '/media/a.png', alt: 'a' } }],
  }),
  embed: () => ({ type: 'embed', attrs: { provider: 'youtube', id: 'dQw4w9WgXcQ' } }),
  map: () => ({ type: 'map', attrs: { lat: 51.5, lon: -0.12, zoom: 15 } }),
  audio: () => ({ type: 'audio', attrs: { src: '/media/a.mp3', title: 'Sound' } }),
  icon: () => createElement('icon'),
  counter: () => createElement('counter'),
  countdown: () => createElement('countdown'),
  progressBar: () => createElement('progress'),
  notice: () => createElement('notice'),
  rating: () => createElement('rating'),
  iconBox: () => createElement('icon-box'),
  socialLinks: () => ({
    type: 'socialLinks',
    attrs: { links: [{ network: 'x', url: 'https://x.com/a' }], size: 'medium', shape: 'plain' },
  }),
  html: () => ({ type: 'html', attrs: { code: '<b>hi</b>', height: 300 } }),
  form: () => createElement('form'),
  siteTitle: () => createElement('site-title'),
  siteMenu: () => createElement('menu'),
  copyright: () => createElement('copyright'),
}

/** Drawn only with a post, a list or the site's own details, so they're checked in the page builder's tests. */
const NEEDS_CONTEXT = new Set([
  'postList',
  'postTitle',
  'archiveTitle',
  'postMeta',
  'tableOfContents',
  'shareLinks',
  'blockquote',
  'bulletList',
  'orderedList',
])

const SITE = {
  title: 'Site',
  tagline: 'A tagline',
  menus: {
    primary: [{ label: 'A', href: '/a', openInNewTab: false, children: [] }],
    footer: [{ label: 'B', href: '/b', openInNewTab: false, children: [] }],
  },
  year: 2026,
}
const draw = (node: AstNode) => {
  const inner = node.type === 'column' ? { type: 'columns', content: [node, node] } : node
  const content = node.type === 'section' ? [node] : [{ type: 'section', content: [inner] }]
  return renderAst({ type: 'doc', content }, { site: SITE as never })
}
const withAttr = (node: AstNode, key: string, value: unknown): AstNode => ({
  ...node,
  attrs: { ...node.attrs, [key]: value },
})

/** Settings that matter to the inbox or the server, not to the page's own look, so they don't draw. */
const NOT_DRAWN = new Set(['form.name'])
/** Values that make sense for a field where just any text wouldn't: a menu has to be one that exists. */
const VALUES: Record<string, unknown[]> = { 'siteMenu.menu': ['primary', 'footer'] }

/** Values to try for a field: every choice, or a few that differ. */
function triesFor(field: Field, type: string): unknown[] {
  const own = 'key' in field ? VALUES[`${type}.${field.key}`] : undefined
  if (own) return own
  switch (field.kind) {
    case 'select':
      return field.options.map(([value]) => (/^\d+$/.test(value) ? Number(value) : value))
    case 'number':
      return [field.min, Math.min(field.max, field.min + (field.step ?? 1) * 3), field.max]
    case 'toggle':
      return [true, false]
    case 'text':
      return ['Alpha words', 'Beta words']
    case 'textarea':
      return ['First message', 'Second message']
    case 'url':
      return ['/one', '/two']
    case 'code':
      return ['<i>one</i>', '<u>two</u>']
    case 'moment':
      return ['2030-01-01T00:00:00Z', '2031-01-01T00:00:00Z']
    case 'color':
      return ['accent', 'contrast', '#123456']
    default:
      return []
  }
}

describe('the content settings', () => {
  test('there are settings for the kinds of element people use most', () => {
    for (const type of [
      'section',
      'columns',
      'column',
      'heading',
      'image',
      'button',
      'spacer',
      'map',
      'embed',
      'notice',
    ]) {
      expect(fieldsFor(type).length).toBeGreaterThan(0)
    }
    expect(fieldsFor('nothing')).toEqual([])
  })

  for (const [type, fields] of Object.entries(CONTENT_FIELDS)) {
    if (NEEDS_CONTEXT.has(type)) continue
    for (const field of fields) {
      if (!('key' in field) || NOT_DRAWN.has(`${type}.${field.key}`)) continue
      test(`${type}: “${field.label}” changes what’s drawn`, () => {
        const make = START[type]
        expect(make).toBeDefined()
        const started = make?.() as AstNode
        // A background colour shows only when there's no background picture over it.
        const base =
          field.key === 'background' ? withAttr(started, 'backgroundSrc', undefined) : started
        const outputs = new Set(
          triesFor(field, type).map((value) => draw(withAttr(base, field.key, value))),
        )
        expect(outputs.size).toBeGreaterThan(1)
      })
    }
  }

  test('no list of choices names the same value twice', () => {
    for (const fields of Object.values(CONTENT_FIELDS)) {
      for (const field of fields) {
        if (field.kind === 'select') {
          expect(new Set(field.options.map(([value]) => value)).size).toBe(field.options.length)
        }
      }
    }
  })
})
