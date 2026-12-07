import { describe, expect, test } from 'bun:test'
import { type AstDoc, toPageModel } from '@funa-cms/shared'
import { canvasShell, DEVICE_WIDTHS, drawPage, rootCssOf } from '../src/editor-v2/canvas-html'
import { fetchSiteStyles, siteStylesOf } from '../src/editor-v2/site-styles'

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

const SITE = `<!doctype html><html lang="dv" dir="rtl"><head>
<style>:root{--of-color-accent:#c8102e}</style>
<style>   </style>
<link rel="stylesheet" href="/_astro/themes.DjO-Y6KT.css">
<link rel="stylesheet" href="/_astro/themes.DjO-Y6KT.css">
<link rel="stylesheet" href="https://evil.example/x.css">
<link rel="stylesheet" href="//evil.example/x.css">
<link rel="stylesheet" href="/a.css?x=1&y=2">
<link rel="stylesheet" href="/x.css&quot; onload=&quot;alert(1)">
<link rel="icon" href="/favicon.ico">
</head><body class="dhivehi"><main>hi</main></body></html>`

describe('the canvas borrowing the live site’s look', () => {
  test('takes the site’s own stylesheets once each, its inline styles and its body class', () => {
    expect(siteStylesOf(SITE, parse)).toEqual({
      links: ['/_astro/themes.DjO-Y6KT.css', '/a.css?x=1&y=2'],
      styles: [':root{--of-color-accent:#c8102e}'],
      bodyClass: 'dhivehi',
    })
  })

  test('refuses a body class that isn’t plain, and a page with no stylesheet to borrow', () => {
    const odd =
      '<head><link rel="stylesheet" href="/a.css"></head><body class="x&quot;><script>alert(1)</script>">'
    expect(siteStylesOf(odd, parse)?.bodyClass).toBe('')
    expect(siteStylesOf('<head><style>a{}</style></head><body class="x"></body>', parse)).toBeNull()
  })

  test('reads the site’s home page, and gives up quietly when it can’t', async () => {
    const page =
      (body: string, type = 'text/html') =>
      async () =>
        new Response(body, { headers: { 'content-type': type } })
    expect((await fetchSiteStyles(page(SITE), parse))?.bodyClass).toBe('dhivehi')
    expect(await fetchSiteStyles(page(SITE, 'application/json'), parse)).toBeNull()
    expect(await fetchSiteStyles(async () => new Response('no', { status: 502 }), parse)).toBeNull()
    expect(
      await fetchSiteStyles(async () => {
        throw new Error('offline')
      }, parse),
    ).toBeNull()
    // The admin's own shell, answering where the site isn't running, isn't a theme.
    expect(
      await fetchSiteStyles(
        page(
          '<head><link rel="stylesheet" href="/admin/a.css"></head><body><div id="root"></div></body>',
        ),
        parse,
      ),
    ).toBeNull()
  })
})

describe('the canvas’s document', () => {
  const base = {
    blocksCss: '.of-section{}',
    rootCss: ':root{--x:1}',
    direction: 'ltr' as const,
    language: 'en',
  }

  test('without the site: the block stylesheet and the theme’s variables', () => {
    const shell = canvasShell(base)
    expect(shell).toContain('<style>.of-section{}</style>')
    expect(shell).toContain('<style>:root{--x:1}</style>')
    expect(shell).toContain('<html lang="en" dir="ltr">')
    expect(shell).toContain('<main id="ev-page"></main>')
    expect(shell).toContain('<body>')
  })

  test('with the site: its stylesheets and body class instead, and the editor’s marks last', () => {
    const shell = canvasShell({
      ...base,
      direction: 'rtl',
      language: 'dv',
      site: { links: ['/a.css'], styles: [':root{--y:2}'], bodyClass: 'dhivehi' },
    })
    expect(shell).toContain('<link rel="stylesheet" href="/a.css">')
    expect(shell).toContain('<style>:root{--y:2}</style>')
    expect(shell).not.toContain('.of-section{}')
    expect(shell).toContain('<body class="dhivehi">')
    expect(shell).toContain('dir="rtl"')
    expect(shell.lastIndexOf('.ev-box')).toBeGreaterThan(shell.indexOf('/a.css'))
  })

  test('the theme’s look becomes variables and the page’s colours, and nothing that could break out', () => {
    const css = rootCssOf({
      '--of-color-accent': '#123456',
      background: '#fff',
      color: '#111',
      fontFamily: 'Georgia, serif',
      '--bad': 'red;} body{display:none',
      '--worse': 'x</style><script>',
      '--comment': '/* x */',
      padding: '9px',
    })
    expect(css).toBe(
      ':root{--of-color-accent:#123456}body{margin:0;background:#fff;color:#111;font-family:Georgia, serif}',
    )
  })

  test('devices have the website’s widths', () => {
    expect(DEVICE_WIDTHS).toEqual({ desktop: null, tablet: 768, phone: 375 })
  })
})

describe('drawing a page for the canvas', () => {
  const doc: AstDoc = {
    type: 'doc',
    content: [
      {
        type: 'section',
        attrs: { width: 'wide', design: { phone: { paddingTop: 'small' }, hidden: ['phone'] } },
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Hi <b>' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Words' }] },
        ],
      },
    ],
  }

  test('every element carries its editor id, and the words are escaped', () => {
    const model = toPageModel(doc)
    const { html, count } = drawPage(model, 'desktop')
    const ids = [...html.matchAll(/data-eid="([A-Za-z0-9_-]+)"/g)].map((match) => match[1])
    expect(count).toBe(3)
    expect(new Set(ids).size).toBe(3)
    for (const id of ids) expect(model.nodes[id as string]).toBeDefined()
    expect(html).toContain('Hi &lt;b&gt;')
    expect(html).toMatch(/<h2 data-eid="[^"]+"/)
    expect(html).toMatch(/<section data-eid="[^"]+" class="of-section/)
  })

  test('shows an element hidden on the device, so it can still be edited, with that device’s styles', () => {
    const model = toPageModel(doc)
    const phone = drawPage(model, 'phone').html
    expect(phone).toContain('Words')
    expect(phone).not.toContain('of-hide-phone')
    expect(phone).toContain('--of-d-pt:var(--of-space-small)')
    expect(drawPage(model, 'desktop').html).not.toContain('--of-d-pt')
  })

  test('without the marker, the website’s own output has no editor ids at all', async () => {
    const { renderAst } = await import('@funa-cms/core-sdk/render')
    expect(renderAst(doc)).not.toContain('data-eid')
  })
})

describe('every part of a page can be found on the canvas', () => {
  const kinds = ['columns-3', 'buttons', 'tabs', 'accordion', 'section'] as const

  test('columns, buttons, tabs and accordion items carry their ids, as every other element does', async () => {
    const { createElement } = await import('../src/builder/model')
    const { renderAst } = await import('@funa-cms/core-sdk/render')
    const doc: AstDoc = {
      type: 'doc',
      content: [
        {
          type: 'section',
          content: ['columns-3', 'buttons', 'tabs', 'accordion'].map((kind) =>
            createElement(kind as (typeof kinds)[number]),
          ),
        },
      ],
    }
    const model = toPageModel(doc)
    const { html } = drawPage(model, 'desktop')
    const ids = new Set([...html.matchAll(/data-eid="([^"]+)"/g)].map((match) => match[1]))
    const typeAt = (id: string) => model.nodes[id as string]?.type
    for (const type of ['column', 'button', 'tab', 'accordionItem']) {
      const expected = Object.values(model.nodes).filter((node) => node.type === type)
      expect(expected.length).toBeGreaterThan(0)
      for (const node of expected) expect(ids.has(node.id)).toBe(true)
    }
    // Everything marked is a node of the page, and each only once.
    for (const id of ids) expect(typeAt(id as string)).toBeDefined()
    expect([...html.matchAll(/data-eid=/g)]).toHaveLength(ids.size)
    // The website's own drawing has none of it.
    expect(renderAst(doc)).not.toContain('data-eid')
  })
})
