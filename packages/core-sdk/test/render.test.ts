import { describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import { mediaIdsOf, renderAst } from '../src'

const render = (...content: AstNode[]) => renderAst({ type: 'doc', content })
const text = (value: string, marks?: AstNode['marks']): AstNode => ({
  type: 'text',
  text: value,
  ...(marks ? { marks } : {}),
})
const p = (...content: AstNode[]): AstNode => ({ type: 'paragraph', content })

describe('structure', () => {
  test.each<[string, AstNode, string]>([
    ['a paragraph', p(text('Hi')), '<p>Hi</p>'],
    ['an empty paragraph', { type: 'paragraph' }, '<p></p>'],
    ['a heading', { type: 'heading', attrs: { level: 3 }, content: [text('T')] }, '<h3>T</h3>'],
    ['a heading with no level', { type: 'heading', content: [text('T')] }, '<h2>T</h2>'],
    [
      'a quote',
      { type: 'blockquote', content: [p(text('Q'))] },
      '<blockquote><p>Q</p></blockquote>',
    ],
    ['a break', { type: 'hardBreak' }, '<br>'],
    ['a rule', { type: 'horizontalRule' }, '<hr>'],
    [
      'a bullet list',
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('a'))] }] },
      '<ul><li><p>a</p></li></ul>',
    ],
    [
      'an ordered list from 3',
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem' }] },
      '<ol start="3"><li></li></ol>',
    ],
    ['an ordered list from 1', { type: 'orderedList', attrs: { start: 1 } }, '<ol></ol>'],
    [
      'a code block',
      { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('let a = 1 < 2\n')] },
      '<pre dir="ltr"><code class="language-ts">let a = 1 &lt; 2\n</code></pre>',
    ],
    [
      'a table',
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [p(text('H'))] },
              { type: 'tableCell', attrs: { colspan: 2, rowspan: 1 }, content: [p(text('C'))] },
            ],
          },
        ],
      },
      '<table><tbody><tr><th><p>H</p></th><td colspan="2"><p>C</p></td></tr></tbody></table>',
    ],
    [
      'an image',
      { type: 'image', attrs: { src: '/a.webp', alt: 'A cat', width: 100, height: 50 } },
      '<img src="/a.webp" alt="A cat" width="100" height="50" loading="lazy" decoding="async">',
    ],
    [
      'an image with no alt',
      { type: 'image', attrs: { src: '/a.webp' } },
      '<img src="/a.webp" alt="" loading="lazy" decoding="async">',
    ],
  ])('%s', (_label, node, html) => {
    expect(render(node)).toBe(html)
  })

  test('marks nest around text', () => {
    expect(render(p(text('x', [{ type: 'bold' }, { type: 'italic' }])))).toBe(
      '<p><em><strong>x</strong></em></p>',
    )
  })

  test('right-to-left direction is carried over, and code stays left-to-right', () => {
    expect(render({ ...p(text('مرحبا')), attrs: { dir: 'rtl' } })).toBe('<p dir="rtl">مرحبا</p>')
  })

  test('an empty document renders to nothing', () => {
    expect(render()).toBe('')
  })
})

describe('links', () => {
  const link = (attrs: Record<string, unknown>) => render(p(text('go', [{ type: 'link', attrs }])))

  test('a normal link', () => {
    expect(link({ href: 'https://a.io/?x=1&y=2' })).toBe(
      '<p><a href="https://a.io/?x=1&amp;y=2">go</a></p>',
    )
  })

  test('new-tab links are protected against window.opener', () => {
    expect(link({ href: '/a', target: '_blank' })).toBe(
      '<p><a href="/a" target="_blank" rel="noopener noreferrer">go</a></p>',
    )
  })

  test('only _blank is allowed as a target', () => {
    expect(link({ href: '/a', target: '_top' })).toBe('<p><a href="/a">go</a></p>')
  })

  test.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
  ])('an unsafe href keeps the text and loses the link: %j', (href) => {
    expect(link({ href })).toBe('<p>go</p>')
  })

  test('a non-string href is ignored', () => {
    expect(link({ href: { toString: 'javascript:alert(1)' } })).toBe('<p>go</p>')
  })
})

describe('nothing in a document can inject markup', () => {
  const payload = '"><script>alert(1)</script><img src=x onerror=alert(1)>'

  // Quotes inside values are escaped, so removing "..." leaves only what a browser would parse as
  // markup. An attribute value is allowed to contain the payload's text, as long as it stays inert.
  const assertInert = (html: string) => {
    const markup = html.replace(/"[^"]*"/g, '""')
    expect(markup).not.toContain('<script')
    expect(markup).not.toContain('<img src=x')
    expect(markup).not.toMatch(/<[a-z][^>]*\sonerror=/i)
  }

  test.each<[string, AstNode]>([
    ['text', p(text(payload))],
    ['code', { type: 'codeBlock', content: [text(payload)] }],
    ['inline code', p(text(payload, [{ type: 'code' }]))],
    ['link title', p(text('x', [{ type: 'link', attrs: { href: '/a', title: payload } }]))],
    ['link href', p(text('x', [{ type: 'link', attrs: { href: `/a${payload}` } }]))],
    ['image alt', { type: 'image', attrs: { src: '/a', alt: payload } }],
    ['image title', { type: 'image', attrs: { src: '/a', title: payload } }],
    ['image src', { type: 'image', attrs: { src: `/a${payload}` } }],
    ['code language', { type: 'codeBlock', attrs: { language: payload } }],
    ['direction', { type: 'paragraph', attrs: { dir: payload } }],
    ['heading level', { type: 'heading', attrs: { level: payload } }],
    ['list start', { type: 'orderedList', attrs: { start: payload } }],
    ['image size', { type: 'image', attrs: { src: '/a', width: payload } }],
    ['cell span', { type: 'tableCell', attrs: { colspan: payload } }],
  ])('through %s', (_label, node) => {
    assertInert(render(node))
  })

  test('single quotes are escaped too', () => {
    expect(render(p(text("it's")))).toBe('<p>it&#39;s</p>')
  })

  test('event handler and style attributes never pass through', () => {
    const html = render({
      type: 'paragraph',
      attrs: { onclick: 'alert(1)', style: 'position:fixed', class: 'x', id: 'y' },
    })
    expect(html).toBe('<p></p>')
  })

  test.each(['javascript:alert(1)', 'data:image/svg+xml,<svg onload=alert(1)>', 'mailto:a@b.io'])(
    'an image with the source %j is dropped',
    (src) => {
      expect(render({ type: 'image', attrs: { src } })).toBe('')
    },
  )

  test.each([0, 7, 1.5, -1])('heading level %d falls back to h2', (level) => {
    expect(render({ type: 'heading', attrs: { level }, content: [text('t')] })).toBe('<h2>t</h2>')
  })
})

describe('unknown nodes', () => {
  test('keep their text and drop their attributes', () => {
    const html = render({
      type: 'seo:callout',
      attrs: { onclick: 'alert(1)', html: '<script>' },
      content: [p(text('kept'))],
    })
    expect(html).toBe('<p>kept</p>')
  })

  test('unknown marks keep their text', () => {
    expect(render(p(text('kept', [{ type: 'plugin:glow', attrs: { css: 'x' } }])))).toBe(
      '<p>kept</p>',
    )
  })

  test('a leaf node with no content renders nothing', () => {
    expect(render({ type: 'plugin:embed', attrs: { url: 'https://a.io' } })).toBe('')
  })
})

describe('uploaded images', () => {
  const upload = {
    url: '/media/cat.png',
    width: 1600,
    height: 800,
    alt: 'ignored: the document has its own',
    variants: [
      { format: 'webp', width: 640, height: 320, url: '/media/cat-640w.webp' },
      { format: 'avif', width: 640, height: 320, url: '/media/cat-640w.avif' },
    ],
  }
  const image = (attrs: Record<string, unknown>) => ({ type: 'image', attrs })

  test('become a picture with a source per format, best first', () => {
    const html = renderAst(
      {
        type: 'doc',
        content: [image({ src: '/media/cat-640w.webp', alt: 'A cat', mediaId: 'M1' })],
      },
      { image: (id) => (id === 'M1' ? upload : undefined) },
    )
    expect(html).toBe(
      '<picture>' +
        '<source type="image/avif" srcset="/media/cat-640w.avif 640w" sizes="auto, 100vw">' +
        '<source type="image/webp" srcset="/media/cat-640w.webp 640w" sizes="auto, 100vw">' +
        '<img src="/media/cat-640w.webp" alt="A cat" width="1600" height="800" loading="lazy" decoding="async">' +
        '</picture>',
    )
  })

  test('stay a plain image when the upload is gone, has no copies, or no lookup is given', () => {
    const doc = { type: 'doc', content: [image({ src: '/media/a.png', mediaId: 'M1' })] } as AstDoc
    const plain = '<img src="/media/a.png" alt="" loading="lazy" decoding="async">'
    expect(renderAst(doc)).toBe(plain)
    expect(renderAst(doc, { image: () => undefined })).toBe(plain)
    expect(
      renderAst(doc, { image: () => ({ ...upload, width: null, height: null, variants: [] }) }),
    ).toBe(plain)
  })

  test('an unsafe address is still dropped, whatever the upload says', () => {
    const doc = {
      type: 'doc',
      content: [image({ src: 'javascript:alert(1)', mediaId: 'M1' })],
    } as AstDoc
    expect(renderAst(doc, { image: () => upload })).toBe('')
  })

  test('their media ids are found anywhere in the document, once each', () => {
    expect(
      mediaIdsOf({
        type: 'doc',
        content: [
          image({ src: '/a', mediaId: 'A' }),
          {
            type: 'blockquote',
            content: [image({ src: '/b', mediaId: 'B' }), image({ src: '/a', mediaId: 'A' })],
          },
          image({ src: '/c' }),
        ],
      }),
    ).toEqual(['A', 'B'])
  })
})
