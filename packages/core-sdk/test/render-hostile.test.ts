import { describe, expect, test } from 'bun:test'
import {
  type AstDoc,
  type AstNode,
  listingElementTypes,
  postElementTypes,
  siteElementTypes,
} from '@funa-cms/shared'
import { type RenderOptions, renderAst } from '../src/render'

/**
 * Content from anywhere (pasted, imported, written through the API by hand) is only ever data. Every
 * element and setting is filled with hostile values here, and what's drawn is checked tag by tag.
 */

const HOSTILE = [
  '"><script>alert(1)</script>',
  "' onerror='alert(1)",
  '" onmouseover="alert(1)',
  'javascript:alert(1)',
  'JaVa\tScRiPt:alert(1)',
  ' \u0001javascript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
  'x);background:url(javascript:alert(1)',
  '</style></title></textarea><img src=x onerror=alert(1)>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
]

const NAMES =
  `align alt anchor aspect background backgroundMediaId backgroundSrc caption code colspan
  columns count depth dir formId full gap headingLevel height help href icon id kind label language lat
  layout level lightbox linkLabel links lon mediaId menu minHeight name networks newTab open options
  overlay padding percent placeholder prefix provider ref required rowspan shape single size source src
  stackOn start done until style submitLabel successMessage suffix tagline target taxonomy text title url value
  verticalAlign width widths zoom items value max rating separator message heading`.split(/\s+/)

const TYPES = [
  'section',
  'columns',
  'column',
  'button',
  'buttons',
  'formField',
  'form',
  'tab',
  'tabs',
  'accordionItem',
  'accordion',
  'savedSection',
  'postList',
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'image',
  'spacer',
  'gallery',
  'embed',
  'slider',
  'icon',
  'socialLinks',
  'counter',
  'progressBar',
  'countdown',
  'notice',
  'rating',
  'iconBox',
  'map',
  'audio',
  'html',
  'searchForm',
  'hardBreak',
  'acme:widget',
  'script',
  'iframe',
  ...siteElementTypes,
  ...postElementTypes,
  ...listingElementTypes,
]

const designOf = (value: string) => {
  const values = Object.fromEntries(
    [
      'width',
      'minHeight',
      'padding',
      'margin',
      'color',
      'background',
      'gradient',
      'opacity',
      'radius',
      'border',
      'borderColor',
      'shadow',
      'fontSize',
      'fontFamily',
      'textAlign',
    ].map((p) => [p, value]),
  )
  return {
    base: values,
    tablet: values,
    phone: values,
    whenHovered: values,
    hover: value,
    animation: value,
    hidden: [value],
  }
}

const nodeOf = (type: string, value: string): AstNode => {
  const attrs: Record<string, unknown> = Object.fromEntries(NAMES.map((name) => [name, value]))
  attrs['design'] = designOf(value)
  const link = { type: 'link', attrs: { href: value, title: value, target: value } }
  const text: AstNode = { type: 'text', text: value, marks: [link, { type: value }] }
  return { type, attrs, content: [text, { type: 'button', attrs }, { type: 'image', attrs }] }
}

/** The values a setting must have to be drawn at all, so the checks reach past the guards. */
const REAL: AstNode[] = [
  {
    type: 'countdown',
    attrs: { until: '2030-01-01T00:00:00Z', label: HOSTILE[0], done: HOSTILE[2] },
  },
  { type: 'embed', attrs: { url: 'https://youtu.be/dQw4w9WgXcQ"><script>', title: HOSTILE[0] } },
  { type: 'map', attrs: { lat: 4.1, lon: 73.5, title: HOSTILE[0] } },
  { type: 'html', attrs: { code: '</iframe><script>alert(1)</script>', title: HOSTILE[2] } },
  { type: 'socialLinks', attrs: { links: HOSTILE.map((url) => ({ network: 'website', url })) } },
  {
    type: 'iconBox',
    attrs: { href: 'javascript:alert(1)', title: HOSTILE[0], linkLabel: HOSTILE[1] },
  },
  { type: 'image', attrs: { src: '/a.png', alt: HOSTILE[2] } },
]

const context = (value: string): RenderOptions => ({
  headingIds: true,
  site: {
    title: value,
    tagline: value,
    year: 2026,
    path: value,
    menus: {
      [value]: [{ label: value, href: value, children: [] } as never],
      primary: [{ label: value, href: value, children: [] } as never],
    },
  },
})

const ALLOWED_FRAMES =
  /^https:\/\/(www\.youtube-nocookie\.com|player\.vimeo\.com|www\.openstreetmap\.org)\//
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z_:][-\w:.]*(?:="[^"<>]*")?)*)\s*(\/?)>/g
const decode = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** Everything wrong with a piece of drawn HTML. */
function faults(html: string): string[] {
  const found: string[] = []
  const rest = html.replace(TAG, (whole, closing: string, name: string, list: string) => {
    const tag = name.toLowerCase()
    if (['script', 'object', 'embed', 'base', 'meta', 'link', 'style'].includes(tag))
      found.push(whole)
    if (closing) return ''
    const attrs = new Map<string, string>()
    for (const [, key, value] of list.matchAll(/([a-zA-Z_:][-\w:.]*)(?:="([^"]*)")?/g)) {
      attrs.set((key as string).toLowerCase(), decode(value ?? ''))
    }
    for (const [key, value] of attrs) {
      if (key.startsWith('on')) found.push(`handler ${whole}`)
      if (['href', 'src', 'action', 'formaction', 'poster', 'srcset'].includes(key)) {
        // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target here.
        const compact = value.replace(/[\u0000- ]/g, '').toLowerCase()
        if (/^(javascript|vbscript|data):/.test(compact)) found.push(`address ${whole}`)
      }
      if (
        key === 'style' &&
        /javascript:|expression\(|url\(\s*['"]?\s*(javascript|data):|[<>{}]/i.test(value)
      ) {
        found.push(`style ${whole}`)
      }
    }
    if (tag === 'iframe') {
      const sandboxed =
        attrs.has('srcdoc') &&
        attrs.has('sandbox') &&
        !attrs.get('sandbox')?.includes('allow-same-origin')
      if (!sandboxed && !ALLOWED_FRAMES.test(attrs.get('src') ?? '')) found.push(`frame ${whole}`)
    }
    return ''
  })
  // Text is escaped, so no angle bracket is left once every well-formed tag is taken out.
  const stray = /<(?!!--)/.exec(rest)
  if (stray) found.push(`stray ${rest.slice(stray.index, stray.index + 80)}`)
  return found
}

describe('hostile content', () => {
  test('the check itself notices what it should', () => {
    expect(faults('<a href="javascript:x">a</a>')).toHaveLength(1)
    expect(faults('<img src="a" onerror="x">')).toHaveLength(1)
    expect(faults('<script>x</script>').length).toBeGreaterThan(0)
    expect(faults('<iframe src="https://evil.example/"></iframe>')).toHaveLength(1)
    expect(faults('<p>a < b</p>')).toHaveLength(1)
  })

  test('no element, setting or style lets anything through, on the site or in the editor', () => {
    const wrong = new Set<string>()
    for (const value of HOSTILE) {
      for (const type of TYPES) {
        const node = nodeOf(type, value)
        const docs: AstDoc[] = [
          { type: 'doc', content: [node] },
          {
            type: 'doc',
            content: [
              { type: 'section', attrs: nodeOf('section', value).attrs ?? {}, content: [node] },
            ],
          },
        ]
        for (const doc of docs) {
          for (const device of [undefined, 'phone'] as const) {
            const html = renderAst(doc, { ...context(value), ...(device ? { device } : {}) })
            for (const fault of faults(html)) wrong.add(`${type}: ${fault}`.slice(0, 200))
          }
        }
      }
    }
    expect([...wrong]).toEqual([])
  })

  test('elements that get past their guards still escape what they carry', () => {
    const html = renderAst({ type: 'doc', content: REAL })
    expect(faults(html)).toEqual([])
    expect(html).toContain('of-map')
    expect(html).toContain('of-html')
  })
})
