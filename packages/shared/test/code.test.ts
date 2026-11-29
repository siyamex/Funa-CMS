import { describe, expect, test } from 'bun:test'
import {
  type AstDoc,
  addsCode,
  cleanDesign,
  cssForStyleElement,
  htmlCodesOf,
  MAX_PAGE_CSS,
  MAX_SITE_CSS,
  pageCssOf,
  parseSetting,
  postCreateSchema,
  postUpdateSchema,
  settingsDefaults,
  withAnimation,
} from '../src'

const doc = (...content: AstDoc['content']): AstDoc => ({ type: 'doc', content })
const html = (code: unknown) => ({ type: 'html', attrs: { code } })

describe('CSS inside a <style> element', () => {
  test('can’t end the element, whatever it holds', () => {
    const css = 'a::after { content: "</style><script>alert(1)</script>" } /* <!-- */'
    const safe = cssForStyleElement(css)
    expect(safe).not.toContain('<')
    expect(safe).toBe(
      'a::after { content: "\\3c /style>\\3c script>alert(1)\\3c /script>" } /* \\3c !-- */',
    )
  })

  test('is otherwise left as it is', () => {
    const css = '.a > .b { color: red } @media (width > 40rem) { .c { margin: 0 } }'
    expect(cssForStyleElement(css)).toBe(css)
  })
})

describe('a page’s CSS', () => {
  test('is read from its settings, or empty', () => {
    expect(pageCssOf({ css: 'p{}' })).toBe('p{}')
    expect(pageCssOf({})).toBe('')
    expect(pageCssOf({ css: 42 })).toBe('')
    expect(pageCssOf(null)).toBe('')
  })

  test('is checked with the post, and kept to its limit', () => {
    const base = { type: 'page', slug: 'a', title: 'A', contentAst: doc() }
    expect(postCreateSchema.safeParse({ ...base, meta: { css: 'p{}' } }).success).toBe(true)
    expect(
      postCreateSchema.safeParse({ ...base, meta: { css: 'a'.repeat(MAX_PAGE_CSS + 1) } }).success,
    ).toBe(false)
    expect(postCreateSchema.safeParse({ ...base, meta: { css: 12 } }).success).toBe(false)
  })

  test('a patch that leaves out its settings leaves them as they are', () => {
    expect(postUpdateSchema.parse({ version: 2, title: 'B' })).toEqual({ version: 2, title: 'B' })
    expect(postUpdateSchema.parse({ version: 2, meta: { css: 'p{}' } }).meta).toEqual({
      css: 'p{}',
    })
  })
})

describe('the site’s CSS', () => {
  test('starts empty, and is kept to its limit', () => {
    expect(settingsDefaults['site.css']).toEqual({ css: '' })
    expect(parseSetting('site.css', { css: 'body{}' })).toEqual({ css: 'body{}' })
    expect(() => parseSetting('site.css', { css: 'a'.repeat(MAX_SITE_CSS + 1) })).toThrow()
    expect(() => parseSetting('site.css', { css: 'a', extra: 1 })).toThrow()
  })
})

describe('HTML elements’ code', () => {
  test('is found wherever the element sits, and blank code is none', () => {
    const found = htmlCodesOf(
      doc(
        { type: 'section', content: [html('<b>1</b>'), html('  ')] },
        {
          type: 'tabs',
          content: [{ type: 'tab', content: [{ type: 'columns', content: [html('<i>2</i>')] }] }],
        },
        html(42),
      ),
    )
    expect(found).toEqual(['<b>1</b>', '<i>2</i>'])
    expect(htmlCodesOf(null)).toEqual([])
  })
})

describe('whether a save adds code', () => {
  const page = (meta: unknown, ...content: AstDoc['content']) => ({
    meta,
    contentAst: doc(...content),
  })

  test('new code, or CSS, is code', () => {
    expect(addsCode(null, page({}, html('<b>x</b>')))).toBe(true)
    expect(addsCode(null, page({ css: 'p{}' }))).toBe(true)
    expect(addsCode(page({}, html('<b>x</b>')), page({}, html('<b>y</b>')))).toBe(true)
    expect(addsCode(page({ css: 'p{}' }), page({ css: 'p{color:red}' }))).toBe(true)
  })

  test('keeping, moving, repeating or removing what’s there isn’t', () => {
    const before = page({ css: 'p{}' }, html('<b>x</b>'), html('<i>y</i>'))
    expect(addsCode(null, page({}))).toBe(false)
    expect(addsCode(null, page({ css: '  ' }, html('')))).toBe(false)
    expect(addsCode(before, page({ css: ' p{} ' }, html('<i>y</i>'), html('<b>x</b>')))).toBe(false)
    expect(
      addsCode(
        before,
        page({ css: 'p{}' }, { type: 'section', content: [html('<b>x</b>')] }, html('<b>x</b>')),
      ),
    ).toBe(false)
    expect(addsCode(before, page({}))).toBe(false)
  })
})

describe('entrance animations', () => {
  test('are one of a few, kept with an element’s design', () => {
    expect(cleanDesign({ animation: 'rise' })).toEqual({ animation: 'rise' })
    expect(cleanDesign({ animation: 'spin' })).toBeNull()
    expect(cleanDesign({ base: { radius: 'large' }, animation: 'fade' })).toEqual({
      base: { radius: 'large' },
      animation: 'fade',
    })
  })

  test('are set and taken away', () => {
    expect(withAnimation({ hidden: ['phone'] }, 'zoom')).toEqual({
      hidden: ['phone'],
      animation: 'zoom',
    })
    expect(withAnimation({ animation: 'zoom' }, undefined)).toBeUndefined()
    expect(withAnimation({ base: { radius: 'small' }, animation: 'fade' }, undefined)).toEqual({
      base: { radius: 'small' },
    })
    expect(withAnimation(undefined, 'spin' as never)).toBeUndefined()
  })
})
