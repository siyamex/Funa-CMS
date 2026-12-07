import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import {
  COLOR,
  colorTokens,
  designProperties,
  designPropertyNames,
  type devices,
  FORM_ID_FIELD,
  FORM_TRAP_FIELD,
} from '@funa-cms/shared'
import {
  DESIGN_CSS,
  designPresentation,
  isDesigned,
  mediaIdsOf,
  type PostHeading,
  postListKey,
  postListsOf,
  type RenderListing,
  type RenderOptions,
  type RenderPost,
  type RenderSite,
  readingMinutesOf,
  renderAst,
  savedSectionIds,
} from '../src'

const doc = (...content: AstNode[]): AstDoc => ({ type: 'doc', content })
const text = (value: string): AstNode => ({ type: 'text', text: value })
const paragraph = (value: string, attrs?: Record<string, unknown>): AstNode => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  content: [text(value)],
})
const section = (attrs: Record<string, unknown>, ...content: AstNode[]): AstNode => ({
  type: 'section',
  attrs,
  content,
})
const html = (...content: AstNode[]) => renderAst(doc(...content))

describe('sections', () => {
  test('carry their width, spacing, height, alignment, anchor and palette colour as classes', () => {
    expect(
      html(
        section(
          {
            width: 'wide',
            padding: 'large',
            minHeight: 'screen',
            align: 'center',
            anchor: 'pricing',
            background: 'accent',
          },
          paragraph('Hi'),
        ),
      ),
    ).toBe(
      '<section id="pricing" class="of-section of-section--wide of-pad-large of-height-screen of-align-center of-bg-accent"><div class="of-section__inner"><p>Hi</p></div></section>',
    )
  })

  test('have defaults, and drop any setting that isn’t one of the choices', () => {
    expect(
      html(
        section(
          {
            width: 'enormous',
            padding: 'medium; color: red',
            minHeight: 42,
            align: 'left',
            anchor: '1-not valid',
            background: 'url(javascript:alert(1))',
          },
          paragraph('Hi'),
        ),
      ),
    ).toBe(
      '<section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"><p>Hi</p></div></section>',
    )
  })

  test('a colour of one’s own is only ever six hex digits, with text that reads on it', () => {
    expect(html(section({ background: '#FFEE00' }, paragraph('Bright')))).toContain(
      'class="of-section of-section--contained of-pad-medium of-bg-custom of-on-dark" style="--of-bg:#ffee00"',
    )
    expect(html(section({ background: '#102030' }, paragraph('Dark')))).toContain('of-on-light')
    for (const sneaky of ['#fff', '#ffffff;x:y', 'red', '#ffffff"><script>', '#gggggg']) {
      const out = html(section({ background: sneaky }, paragraph('x')))
      expect(out).not.toContain('style=')
      expect(out).not.toContain('<script>')
    }
  })

  test('a background image sits behind the content, shaded, with no text of its own for readers', () => {
    const out = renderAst(
      doc(
        section(
          { backgroundSrc: '/media/hero.jpg', backgroundMediaId: 'm1', overlay: 55 },
          paragraph('Over the image'),
        ),
      ),
      {
        image: () => ({
          url: '/media/hero.jpg',
          width: 1600,
          height: 900,
          alt: 'Should not be read',
          variants: [{ format: 'webp', width: 800, height: 450, url: '/media/hero-800w.webp' }],
        }),
      },
    )
    expect(out).toContain(
      'class="of-section of-section--contained of-pad-medium of-section--image of-on-light"',
    )
    expect(out).toContain('style="--of-overlay:0.55"')
    expect(out).toContain('<div class="of-section__media" aria-hidden="true"><picture>')
    expect(out).toContain('alt=""')
    expect(out).not.toContain('Should not be read')
    // An image address that isn't safe leaves the section without one.
    const unsafe = html(section({ backgroundSrc: 'javascript:alert(1)' }, paragraph('x')))
    expect(unsafe).not.toContain('of-section__media')
    expect(mediaIdsOf(doc(section({ backgroundMediaId: 'm1' }, paragraph('x'))))).toEqual(['m1'])
  })

  test('a section inside a section is just its content', () => {
    expect(html(section({}, section({ background: 'accent' }, paragraph('Inner'))))).toBe(
      '<section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"><p>Inner</p></div></section>',
    )
  })
})

describe('a designed page', () => {
  test('is one laid out in sections, with anything between them in a readable band', () => {
    const designed = doc(
      paragraph('Before'),
      section({}, paragraph('In')),
      paragraph('Between'),
      paragraph('Still between'),
    )
    expect(isDesigned(designed)).toBe(true)
    expect(renderAst(designed)).toBe(
      '<div class="of-flow"><p>Before</p></div><section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"><p>In</p></div></section><div class="of-flow"><p>Between</p><p>Still between</p></div>',
    )
    // A page of plain text is unchanged.
    expect(isDesigned(doc(paragraph('Plain')))).toBe(false)
    expect(html(paragraph('Plain'))).toBe('<p>Plain</p>')
  })
})

describe('columns', () => {
  const column = (attrs: Record<string, unknown>, value: string): AstNode => ({
    type: 'column',
    attrs,
    content: [paragraph(value)],
  })

  test('share the row equally, or by the widths given, and stack where asked', () => {
    expect(
      html({
        type: 'columns',
        attrs: { gap: 'large', stackOn: 'tablet', verticalAlign: 'center' },
        content: [column({ width: 30 }, 'Narrow'), column({}, 'Rest')],
      }),
    ).toBe(
      '<div class="of-columns of-gap-large of-stack-tablet of-valign-center"><div class="of-column of-column--sized" style="--of-col:30%"><p>Narrow</p></div><div class="of-column"><p>Rest</p></div></div>',
    )
  })

  test('refuse widths out of range, wrap stray content, and stop at six', () => {
    const out = html({
      type: 'columns',
      content: [
        column({ width: 95 }, 'Too wide'),
        column({ width: '40%; display:none' }, 'Not a number'),
        paragraph('Stray'),
        ...Array.from({ length: 5 }, (_, index) => column({}, `Extra ${index}`)),
      ],
    })
    expect(out).not.toContain('style=')
    expect(out).toContain('<div class="of-column"><p>Stray</p></div>')
    expect(out.match(/class="of-column"/g)).toHaveLength(6)
    expect(out).not.toContain('Extra 3')
    // A column on its own is simply its content.
    expect(html(column({ width: 50 }, 'Alone'))).toBe('<p>Alone</p>')
  })
})

describe('buttons', () => {
  const button = (attrs: Record<string, unknown>): AstNode => ({ type: 'button', attrs })

  test('are links with a style and size, side by side', () => {
    expect(
      html({
        type: 'buttons',
        attrs: { align: 'center' },
        content: [
          button({ label: 'Start', href: '/start', style: 'primary', size: 'large' }),
          button({ label: 'Docs', href: 'https://docs.example', style: 'outline', newTab: true }),
        ],
      }),
    ).toBe(
      '<div class="of-buttons of-align-center"><a class="of-button of-button--primary of-button--large" href="/start">Start</a><a class="of-button of-button--outline of-button--medium" href="https://docs.example" target="_blank" rel="noopener noreferrer">Docs</a></div>',
    )
  })

  test('without a safe link still show, and without a label don’t', () => {
    expect(html(button({ label: '<b>Go</b>', href: 'javascript:alert(1)' }))).toBe(
      '<div class="of-buttons"><span class="of-button of-button--primary of-button--medium">&lt;b&gt;Go&lt;/b&gt;</span></div>',
    )
    expect(html(button({ label: '   ', href: '/x' }))).toBe('')
    expect(html({ type: 'buttons', content: [paragraph('Not a button')] })).toBe('')
  })
})

describe('spacers, galleries and videos', () => {
  test('a spacer is an empty block of a chosen size', () => {
    expect(html({ type: 'spacer', attrs: { size: 'large' } })).toBe(
      '<div class="of-spacer of-spacer--large" aria-hidden="true"></div>',
    )
    expect(html({ type: 'spacer', attrs: { size: '999px' } })).toBe(
      '<div class="of-spacer of-spacer--medium" aria-hidden="true"></div>',
    )
  })

  test('a gallery shows its images in as many columns as asked, and nothing else', () => {
    const image = (src: string): AstNode => ({ type: 'image', attrs: { src, alt: src } })
    expect(
      html({
        type: 'gallery',
        attrs: { columns: 4, gap: 'small' },
        content: [
          image('/a.png'),
          paragraph('Not an image'),
          // Carries an image's address, but isn't an image, so it has no place here.
          { type: 'video', attrs: { src: '/clip.png', alt: 'clip' } },
          image('javascript:x'),
          image('/b.png'),
        ],
      }),
    ).toBe(
      '<div class="of-gallery of-gap-small" style="--of-gallery-columns:4"><figure class="of-gallery__item"><img src="/a.png" alt="/a.png" loading="lazy" decoding="async"></figure><figure class="of-gallery__item"><img src="/b.png" alt="/b.png" loading="lazy" decoding="async"></figure></div>',
    )
    expect(html({ type: 'gallery', attrs: { columns: 12 }, content: [image('/a.png')] })).toContain(
      '--of-gallery-columns:3',
    )
  })

  test('a video loads only its provider’s own player, from a privacy-respecting address', () => {
    expect(
      html({ type: 'embed', attrs: { provider: 'youtube', id: 'dQw4w9WgXcQ', title: 'A song' } }),
    ).toBe(
      '<div class="of-embed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="A song" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen="" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>',
    )
    expect(html({ type: 'embed', attrs: { provider: 'vimeo', id: '76979871' } })).toContain(
      'src="https://player.vimeo.com/video/76979871?dnt=1" title="Vimeo video"',
    )
    for (const attrs of [
      { provider: 'youtube', id: 'abc" onload="x' },
      { provider: 'youtube', id: '../../evil' },
      { provider: 'evil.example', id: 'dQw4w9WgXcQ' },
      { provider: 'vimeo', id: 'abc' },
    ]) {
      expect(html({ type: 'embed', attrs })).toBe('')
    }
  })
})

describe('text alignment', () => {
  test('centres or ends paragraphs and headings, and ignores anything else', () => {
    expect(html(paragraph('Mid', { align: 'center' }))).toBe('<p class="of-align-center">Mid</p>')
    expect(
      html({ type: 'heading', attrs: { level: 2, align: 'end' }, content: [text('End')] }),
    ).toBe('<h2 class="of-align-end">End</h2>')
    expect(html(paragraph('Odd', { align: 'justify" onclick="x' }))).toBe('<p>Odd</p>')
    expect(html(paragraph('Start', { align: 'start' }))).toBe('<p>Start</p>')
  })
})

describe('an element’s own styles', () => {
  const styled = (design: unknown) => paragraph('Hi', { design })

  test('become classes, each with a custom property holding its value', () => {
    expect(
      html(
        styled({
          base: { paddingTop: 'large', fontSize: 'xlarge', textColor: 'accent', radius: 'none' },
        }),
      ),
    ).toBe(
      '<p class="of-d-pt of-d-tc of-d-fs of-d-br" style="--of-d-pt:var(--of-space-large);--of-d-tc:var(--of-color-accent);--of-d-fs:var(--of-text-xlarge);--of-d-br:0">Hi</p>',
    )
  })

  test('tablets and phones get their own, and devices it’s hidden on hide it', () => {
    const out = html(
      styled({
        base: { fontSize: 'huge' },
        tablet: { fontSize: 'xxlarge' },
        phone: { fontSize: 'large', marginBottom: 'none' },
        hidden: ['tablet'],
      }),
    )
    expect(out).toBe(
      '<p class="of-d-fs of-d-fs-t of-d-mb-p of-d-fs-p of-hide-tablet" style="--of-d-fs:var(--of-text-huge);--of-d-fs-t:var(--of-text-xxlarge);--of-d-mb-p:0;--of-d-fs-p:var(--of-text-large)">Hi</p>',
    )
  })

  test('for one device, as the page builder shows it: what applies there, and nothing hidden', () => {
    const design = {
      base: { fontSize: 'huge', paddingTop: 'small' },
      tablet: { fontSize: 'xxlarge' },
      phone: { paddingTop: 'none' },
      hidden: ['phone'],
    }
    const on = (device: (typeof devices)[number]) => renderAst(doc(styled(design)), { device })
    expect(on('desktop')).toBe(
      '<p class="of-d-pt of-d-fs" style="--of-d-pt:var(--of-space-small);--of-d-fs:var(--of-text-huge)">Hi</p>',
    )
    // A tablet has its own size and desktop's spacing; a phone, the tablet's size and its own spacing.
    expect(on('tablet')).toBe(
      '<p class="of-d-pt of-d-fs" style="--of-d-pt:var(--of-space-small);--of-d-fs:var(--of-text-xxlarge)">Hi</p>',
    )
    expect(on('phone')).toBe(
      '<p class="of-d-pt of-d-fs" style="--of-d-pt:0;--of-d-fs:var(--of-text-xxlarge)">Hi</p>',
    )
  })

  test('a background brings readable text with it', () => {
    expect(html(styled({ base: { background: 'contrast' } }))).toContain(
      'style="--of-d-bg:var(--of-color-contrast);--of-d-on:var(--of-color-on-contrast)"',
    )
    expect(html(styled({ base: { background: '#1A1A40' } }))).toContain(
      '--of-d-bg:#1a1a40;--of-d-on:#ffffff',
    )
    expect(html(styled({ phone: { background: '#fafad2' } }))).toContain(
      '--of-d-bg-p:#fafad2;--of-d-on-p:#111111',
    )
  })

  test('anything not on a list is dropped, one bad value at a time, and can’t reach the page', () => {
    const out = html(
      styled({
        base: {
          fontSize: 'xlarge',
          textColor: 'red;}</style><script>alert(1)</script>',
          background: '#abc',
          paddingTop: 'calc(100vh)',
          shadow: 'large',
          made: 'up',
        },
        tablet: 'not a set of styles',
        phone: { radius: ['full'] },
        hidden: ['tablet', 'tv', 'tablet'],
        extra: { fontSize: 'huge' },
      }),
    )
    expect(out).toBe(
      '<p class="of-d-fs of-d-sh of-hide-tablet" style="--of-d-fs:var(--of-text-xlarge);--of-d-sh:var(--of-shadow-large)">Hi</p>',
    )
    for (const design of [
      null,
      'large',
      7,
      [],
      { base: { fontSize: 'enormous' } },
      { hidden: 'phone' },
    ]) {
      expect(html(styled(design))).toBe('<p>Hi</p>')
    }
  })

  test('every kind of block carries its styles, on its own element', () => {
    const design = { base: { marginTop: 'small' } }
    const mark = 'class="of-d-mt" style="--of-d-mt:var(--of-space-small)"'
    const item = (value: string): AstNode => ({ type: 'listItem', content: [paragraph(value)] })
    const blocks: [AstNode, string][] = [
      [{ type: 'heading', attrs: { level: 3, design }, content: [text('H')] }, `<h3 ${mark}>`],
      [
        { type: 'blockquote', attrs: { design }, content: [paragraph('Q')] },
        `<blockquote ${mark}>`,
      ],
      [
        { type: 'bulletList', attrs: { design }, content: [item('A')] },
        `<ul ${mark}><li><p>A</p></li></ul>`,
      ],
      [{ type: 'orderedList', attrs: { design }, content: [item('A')] }, `<ol ${mark}>`],
      [{ type: 'codeBlock', attrs: { design }, content: [text('x')] }, `<pre ${mark} dir="ltr">`],
      [{ type: 'horizontalRule', attrs: { design } }, `<hr ${mark}>`],
      [{ type: 'spacer', attrs: { design } }, 'class="of-spacer of-spacer--medium of-d-mt"'],
      [
        { type: 'embed', attrs: { provider: 'vimeo', id: '76979871', design } },
        'class="of-embed of-d-mt"',
      ],
      [
        {
          type: 'table',
          attrs: { design },
          content: [
            { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('c')] }] },
          ],
        },
        `<table ${mark}>`,
      ],
      [
        { type: 'image', attrs: { src: '/a.jpg', alt: 'A', design } },
        '<div class="of-image of-d-mt" style="--of-d-mt:var(--of-space-small)"><img src="/a.jpg"',
      ],
      [
        section({ design }, paragraph('S')),
        'class="of-section of-section--contained of-pad-medium of-d-mt"',
      ],
      [
        {
          type: 'columns',
          attrs: { design },
          content: [{ type: 'column', attrs: { width: 40, design }, content: [paragraph('C')] }],
        },
        'class="of-columns of-gap-medium of-stack-phone of-d-mt" style="--of-d-mt:var(--of-space-small)"><div class="of-column of-column--sized of-d-mt" style="--of-col:40%;--of-d-mt:var(--of-space-small)">',
      ],
      [
        {
          type: 'buttons',
          attrs: { design },
          content: [{ type: 'button', attrs: { label: 'Go', href: '/go', design } }],
        },
        '<div class="of-buttons of-d-mt" style="--of-d-mt:var(--of-space-small)"><a class="of-button of-button--primary of-button--medium of-d-mt" style="--of-d-mt:var(--of-space-small)" href="/go">',
      ],
      [
        {
          type: 'gallery',
          attrs: { design },
          content: [{ type: 'image', attrs: { src: '/g.jpg' } }],
        },
        'class="of-gallery of-gap-medium of-d-mt" style="--of-gallery-columns:3;--of-d-mt:var(--of-space-small)"',
      ],
    ]
    for (const [node, expected] of blocks) {
      expect({ type: node.type, out: html(node) }).toEqual({
        type: node.type,
        out: expect.stringContaining(expected),
      })
    }
    // An image without styles of its own isn't boxed, and list items never carry styles.
    expect(html({ type: 'image', attrs: { src: '/a.jpg', alt: 'A' } })).toStartWith('<img')
    expect(html({ type: 'bulletList', content: [{ ...item('A'), attrs: { design } }] })).toBe(
      '<ul><li><p>A</p></li></ul>',
    )
  })

  test('the builder’s presentation for one device matches the website’s', () => {
    const attrs = {
      design: { base: { radius: 'large' }, phone: { radius: 'small' }, hidden: ['phone'] },
    }
    expect(designPresentation(attrs, 'phone')).toEqual({
      classNames: ['of-d-br'],
      style: { '--of-d-br': 'var(--of-radius-small)' },
    })
    expect(designPresentation(attrs).classNames).toEqual(['of-d-br', 'of-d-br-p', 'of-hide-phone'])
  })
})

describe('blocks.css', () => {
  const css = readFileSync(new URL('../styles/blocks.css', import.meta.url), 'utf8')
  const rootTokens = new Set(
    [...(css.match(/:where\(:root\) \{[^}]*\}/)?.[0] ?? '').matchAll(/(--of-[a-z-]+):/g)].map(
      (match) => match[1],
    ),
  )

  test('has a rule for every style, on every device, applying its own property', () => {
    const [desktop, rest] = css.split('@media (max-width: 63.99rem) {')
    const [tablet, phone] = (rest ?? '').split('@media (max-width: 47.99rem) {')
    for (const property of designPropertyNames) {
      const { code } = DESIGN_CSS[property]
      for (const [part, suffix] of [
        [desktop, ''],
        [tablet, '-t'],
        [phone, '-p'],
      ] as const) {
        const rule = new RegExp(
          `\\.of-d-${code}${suffix} \\{\\s*[a-z-]+: var\\(--of-d-${code}${suffix}\\) !important;`,
        )
        expect({ property, suffix, found: rule.test(part ?? '') }).toEqual({
          property,
          suffix,
          found: true,
        })
      }
    }
  })

  test('defines every token a style’s choices refer to', () => {
    for (const property of designPropertyNames) {
      const allowed = designProperties[property]
      // Colours are the theme's tokens; lengths, opacity and gradients are checked values, not tokens.
      const choices = allowed === COLOR ? colorTokens : Array.isArray(allowed) ? allowed : []
      for (const choice of choices) {
        const value = DESIGN_CSS[property].value(choice)
        for (const [, name] of value.matchAll(/var\((--of-[a-z-]+)\)/g)) {
          expect({ property, choice, name, defined: rootTokens.has(name as string) }).toEqual({
            property,
            choice,
            name,
            defined: true,
          })
        }
      }
    }
  })

  test('hides each device’s elements only at that device’s widths', () => {
    expect(css).toMatch(
      /@media \(min-width: 64rem\) \{\s*\.of-hide-desktop \{\s*display: none !important;/,
    )
    expect(css).toMatch(
      /@media \(min-width: 48rem\) and \(max-width: 63\.99rem\) \{\s*\.of-hide-tablet \{\s*display: none !important;/,
    )
    expect(css).toMatch(
      /@media \(max-width: 47\.99rem\) \{\s*\.of-hide-phone \{\s*display: none !important;/,
    )
  })
})

describe('a site’s own header and footer', () => {
  const site: RenderSite = {
    title: 'Field <Notes>',
    tagline: 'Small things',
    menus: {
      primary: [
        {
          label: 'Home',
          href: '/',
          openInNewTab: false,
          children: [{ label: 'Team', href: '/about/team', openInNewTab: false, children: [] }],
        },
        { label: 'About', href: '/about', openInNewTab: true, children: [] },
        { label: 'Bad', href: 'javascript:alert(1)', openInNewTab: false, children: [] },
      ],
      footer: [],
    },
    path: '/about',
    year: 2031,
  }
  const drawn = (node: AstNode, options: Partial<RenderOptions> = {}) =>
    renderAst(doc(node), { site, ...options })

  test('the title links home, escaped, with the tagline only when asked', () => {
    expect(drawn({ type: 'siteTitle' })).toBe(
      '<div class="of-site-title"><a class="of-site-title__name" href="/" rel="home">Field &lt;Notes&gt;</a></div>',
    )
    expect(drawn({ type: 'siteTitle', attrs: { tagline: true, align: 'center' } })).toBe(
      '<div class="of-site-title of-align-center"><a class="of-site-title__name" href="/" rel="home">Field &lt;Notes&gt;</a><p class="of-site-title__tagline">Small things</p></div>',
    )
  })

  test('a menu lists its links, nested, marks the current page, and drops unsafe ones', () => {
    const menu = drawn({ type: 'siteMenu', attrs: { menu: 'primary', layout: 'column' } })
    expect(menu).toBe(
      '<nav class="of-menu of-menu--column" aria-label="Main"><ul><li><a href="/">Home</a><ul class="of-menu__sub"><li><a href="/about/team">Team</a></li></ul></li><li><a href="/about" aria-current="page" target="_blank" rel="noopener noreferrer">About</a></li></ul></nav>',
    )
    expect(menu).not.toContain('javascript')
  })

  test('a menu that’s empty or missing is nothing on the site, and a note in the builder', () => {
    expect(drawn({ type: 'siteMenu', attrs: { menu: 'footer' } })).toBe('')
    expect(drawn({ type: 'siteMenu', attrs: { menu: 'nowhere' } })).toBe('')
    expect(drawn({ type: 'siteMenu', attrs: { menu: 'footer' } }, { device: 'desktop' })).toContain(
      'The “footer” menu has no links yet.',
    )
    // A name that isn't a menu's falls back to the main one, and can't reach the markup.
    expect(drawn({ type: 'siteMenu', attrs: { menu: '"><script>' } })).toContain(
      'aria-label="Main"',
    )
    // An inherited name isn't a menu.
    expect(drawn({ type: 'siteMenu', attrs: { menu: 'constructor' } })).toBe('')
  })

  test('the author can name a menu for screen readers, and lay it out', () => {
    expect(
      drawn({ type: 'siteMenu', attrs: { menu: 'primary', label: 'Sections <b>', align: 'end' } }),
    ).toStartWith('<nav class="of-menu of-menu--row of-align-end" aria-label="Sections &lt;b&gt;">')
  })

  test('the copyright line has this year, the site’s title and the author’s own words', () => {
    expect(drawn({ type: 'copyright', attrs: { text: 'All rights <reserved>.' } })).toBe(
      '<p class="of-copyright">© 2031 Field &lt;Notes&gt; All rights &lt;reserved&gt;.</p>',
    )
  })

  test('each carries its own styles', () => {
    const styled = drawn({
      type: 'copyright',
      attrs: { design: { base: { fontSize: 'small' } } },
    })
    expect(styled).toContain('class="of-copyright of-d-fs"')
    expect(styled).toContain('--of-d-fs:var(--of-text-small)')
  })

  test('without the site, as in a page’s saved content, they draw nothing', () => {
    for (const type of ['siteTitle', 'siteMenu', 'copyright']) {
      expect(renderAst(doc({ type, attrs: { menu: 'primary' } }))).toBe('')
    }
  })

  test('blocks.css styles each of them', () => {
    const css = readFileSync(new URL('../styles/blocks.css', import.meta.url), 'utf8')
    for (const name of [
      '.of-site-part',
      '.of-site-title__name',
      '.of-menu__sub',
      '.of-copyright',
    ]) {
      expect(css).toContain(name)
    }
  })
})

describe('interactive elements', () => {
  const item = (type: string, label: unknown, ...content: AstNode[]): AstNode => ({
    type,
    attrs: { label },
    content,
  })

  test('an accordion is a <details> per item, open where asked, one-at-a-time for the script', () => {
    const out = html({
      type: 'accordion',
      attrs: { single: true },
      content: [
        item('accordionItem', 'Who <are> you?', paragraph('Us.')),
        { type: 'accordionItem', attrs: { label: '', open: true }, content: [paragraph('Open.')] },
        paragraph('Not an item'),
      ],
    })
    expect(out).toBe(
      '<div class="of-accordion" data-of-single=""><details class="of-accordion__item"><summary class="of-accordion__summary">Who &lt;are&gt; you?</summary><div class="of-accordion__body"><p>Us.</p></div></details><details class="of-accordion__item" open><summary class="of-accordion__summary">Details</summary><div class="of-accordion__body"><p>Open.</p></div></details></div>',
    )
    expect(html({ type: 'accordion', content: [] })).toBe('')
  })

  test('tabs are a heading and content each, numbered when unnamed, at the level chosen', () => {
    const out = html({
      type: 'tabs',
      attrs: { headingLevel: 2 },
      content: [item('tab', 'One', paragraph('First.')), item('tab', 42, paragraph('Second.'))],
    })
    expect(out).toBe(
      '<div class="of-tabs" data-of-tabs=""><div class="of-tabs__panel"><h2 class="of-tabs__label">One</h2><p>First.</p></div><div class="of-tabs__panel"><h2 class="of-tabs__label">Tab 2</h2><p>Second.</p></div></div>',
    )
    expect(
      html({ type: 'tabs', attrs: { headingLevel: 9 }, content: [item('tab', 'A')] }),
    ).toContain('<h3 class="of-tabs__label">A</h3>')
    const many = Array.from({ length: 20 }, (_, n) => item('tab', `T${n}`))
    expect(html({ type: 'tabs', content: many }).match(/of-tabs__panel/g)).toHaveLength(12)
  })

  test('a slider is a labelled carousel of its images, each a numbered slide', () => {
    const image = (src: string): AstNode => ({ type: 'image', attrs: { src, alt: src } })
    const out = html({
      type: 'slider',
      attrs: { aspect: 'square', label: 'Our <rooms>' },
      content: [image('/a.jpg'), image('javascript:alert(1)'), image('/b.jpg')],
    })
    expect(out).toStartWith(
      '<div class="of-slider of-slider--square" data-of-slider="" role="region" aria-roledescription="carousel" aria-label="Our &lt;rooms&gt;"><div class="of-slider__track" tabindex="0">',
    )
    // The unsafe image is left out, and the count is of those shown.
    expect(out.match(/aria-roledescription="slide"/g)).toHaveLength(2)
    expect(out).toContain('aria-label="2 of 2"')
    expect(out).not.toContain('javascript')
    expect(
      html({ type: 'slider', attrs: { aspect: 'tall' }, content: [image('/a.jpg')] }),
    ).toContain('of-slider--wide')
    expect(html({ type: 'slider', content: [] })).toBe('')
  })

  test('a gallery with a lightbox links each image to itself', () => {
    const out = html({
      type: 'gallery',
      attrs: { lightbox: true },
      content: [{ type: 'image', attrs: { src: '/big.jpg', alt: 'Big' } }],
    })
    expect(out).toContain('data-of-lightbox=""')
    expect(out).toContain('<a class="of-gallery__open" href="/big.jpg"><img')
    const plain = html({
      type: 'gallery',
      content: [{ type: 'image', attrs: { src: '/big.jpg' } }],
    })
    expect(plain).not.toContain('of-gallery__open')
    expect(plain).not.toContain('data-of-lightbox')
  })

  test('an icon is one of the renderer’s own, named only when it means something', () => {
    const named = html({ type: 'icon', attrs: { name: 'heart', size: 'large', label: 'We <3 it' } })
    expect(named).toStartWith(
      '<div class="of-icon of-icon--large" role="img" aria-label="We &lt;3 it"><svg class="of-icon__svg" viewBox="0 0 24 24"',
    )
    const decorative = html({ type: 'icon', attrs: { name: 'star', align: 'center' } })
    expect(decorative).toStartWith(
      '<div class="of-icon of-icon--medium of-align-center" aria-hidden="true">',
    )
    expect(html({ type: 'icon', attrs: { name: '<script>' } })).toBe('')
    expect(html({ type: 'icon', attrs: { name: 'toString' } })).toBe('')
  })

  test('social links show usable links only, each named, with their mark', () => {
    const out = html({
      type: 'socialLinks',
      attrs: {
        shape: 'circle',
        links: [
          { network: 'instagram', url: 'https://instagram.com/us' },
          { network: 'email', url: 'mailto:hi@example.com' },
          { network: 'x', url: 'javascript:alert(1)' },
        ],
      },
    })
    expect(out).toStartWith('<ul class="of-social of-social--medium of-social--circle">')
    expect(out).toContain(
      '<a class="of-social__link" href="https://instagram.com/us" aria-label="Instagram" title="Instagram" rel="me noopener"><svg',
    )
    expect(out).toContain('href="mailto:hi@example.com" aria-label="Email" title="Email"><svg')
    expect(out).not.toContain('javascript')
    expect(html({ type: 'socialLinks', attrs: { links: [] } })).toBe('')
  })

  test('a map is OpenStreetMap’s, named, with a link to the full map', () => {
    const out = html({
      type: 'map',
      attrs: { lat: 51.5072, lon: -0.1276, zoom: 14, title: 'Our <shop>', height: 'large' },
    })
    expect(out).toStartWith(
      '<figure class="of-map of-map--large"><iframe src="https://www.openstreetmap.org/export/embed.html?bbox=',
    )
    expect(out).toContain(
      'title="Map of Our &lt;shop&gt;" loading="lazy" referrerpolicy="no-referrer"',
    )
    expect(out).toContain(
      'Our &lt;shop&gt; · <a href="https://www.openstreetmap.org/?mlat=51.5072&amp;mlon=-0.1276#map=14/51.5072/-0.1276">View a larger map</a>',
    )
    expect(html({ type: 'map', attrs: { lat: 'x', lon: 0 } })).toBe('')
  })

  test('audio plays from a safe address, titled', () => {
    expect(html({ type: 'audio', attrs: { src: '/media/talk.mp3', title: 'A <talk>' } })).toBe(
      '<figure class="of-audio"><figcaption class="of-audio__title">A &lt;talk&gt;</figcaption><audio controls="" preload="metadata" src="/media/talk.mp3" aria-label="A &lt;talk&gt;"></audio></figure>',
    )
    expect(html({ type: 'audio', attrs: { src: 'javascript:alert(1)' } })).toBe('')
    expect(html({ type: 'audio', attrs: { src: '' } })).toBe('')
  })

  test('each carries its own styles', () => {
    const design = { base: { marginTop: 'large' } }
    for (const node of [
      { type: 'accordion', attrs: { design }, content: [item('accordionItem', 'A')] },
      { type: 'tabs', attrs: { design }, content: [item('tab', 'A')] },
      { type: 'icon', attrs: { name: 'star', design } },
      { type: 'map', attrs: { lat: 1, lon: 1, design } },
    ] as AstNode[]) {
      expect(html(node)).toContain('of-d-mt')
    }
  })

  test('blocks.css styles each of them', () => {
    const css = readFileSync(new URL('../styles/blocks.css', import.meta.url), 'utf8')
    for (const name of [
      '.of-accordion__summary',
      '.of-tabs__tab[aria-selected="true"]',
      '.of-tabs__panel[hidden]',
      '.of-slider__track',
      '.of-lightbox',
      '.of-icon--xlarge',
      '.of-social--circle',
      '.of-map--large',
      '.of-audio',
    ]) {
      expect(css).toContain(name)
    }
  })
})

describe('saved sections kept in sync', () => {
  const id = '01J00000000000000000000SAV'
  const other = '01J00000000000000000000XTH'
  const savedDoc = doc(section({ padding: 'small' }, paragraph('Open nine to five.')))
  const sections = (ref: string) =>
    ref === id
      ? savedDoc
      : ref === other
        ? doc({ type: 'savedSection', attrs: { ref: id } }, section({}, paragraph('Other')))
        : undefined

  test('draw what the saved one holds now, among the page’s own sections', () => {
    const page = doc(section({}, paragraph('Welcome')), {
      type: 'savedSection',
      attrs: { ref: id },
    })
    expect(isDesigned(doc({ type: 'savedSection', attrs: { ref: id } }))).toBe(true)
    const out = renderAst(page, { sections })
    expect(out).toContain('<p>Open nine to five.</p>')
    expect(out).not.toContain('of-flow')
    expect(out.match(/<section/g)).toHaveLength(2)
  })

  test('draw nothing when it’s gone, unknown, or would hold another', () => {
    expect(renderAst(doc({ type: 'savedSection', attrs: { ref: id } }))).toBe('')
    expect(renderAst(doc({ type: 'savedSection', attrs: { ref: 'nope' } }), { sections })).toBe('')
    const looped = renderAst(doc({ type: 'savedSection', attrs: { ref: other } }), { sections })
    expect(looped).toContain('<p>Other</p>')
    expect(looped).not.toContain('nine to five')
    // Inside a section, it isn't a section of its own.
    expect(
      renderAst(doc(section({}, { type: 'savedSection', attrs: { ref: id } })), { sections }),
    ).toBe(
      '<section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"></div></section>',
    )
  })

  test('are listed by id, once each, for looking them up together', () => {
    expect(
      savedSectionIds(
        doc(
          { type: 'savedSection', attrs: { ref: id } },
          { type: 'savedSection', attrs: { ref: id } },
          { type: 'savedSection', attrs: { ref: 'bad' } },
        ),
      ),
    ).toEqual([id])
  })
})

describe('the blog’s templates', () => {
  const post: RenderPost = {
    title: 'Hello <world>',
    path: '/2026/11/hello',
    url: 'https://notes.example/2026/11/hello',
    publishedAt: '2026-11-03T10:00:00.000Z',
    updatedAt: '2026-11-05T10:00:00.000Z',
    author: { name: 'Ada', path: '/author/01J0000000000000000000000A' },
    featuredImage: {
      url: '/media/cover.jpg',
      width: 1200,
      height: 600,
      alt: 'A <cover>',
      variants: [],
    },
    excerpt: 'About hello',
    contentHtml: '<h2 id="first">First</h2><p>Words.</p>',
    terms: [
      {
        taxonomy: 'category',
        taxonomyName: 'Categories',
        name: 'Travel',
        slug: 'travel',
        path: '/category/travel',
      },
      { taxonomy: 'tag', taxonomyName: 'Tags', name: 'Sea <side>', slug: 'sea', path: '/tag/sea' },
    ],
    headings: [
      { level: 2, text: 'First', id: 'first' },
      { level: 3, text: 'Inner <b>', id: 'inner' },
      { level: 4, text: 'Deep', id: 'deep' },
    ],
    readingMinutes: 4,
  }
  const item = (n: number) => ({
    id: `01J0000000000000000000000${n}`,
    type: 'post',
    title: `Post <${n}>`,
    excerpt: `About ${n}`,
    path: `/2026/11/post-${n}`,
    publishedAt: '2026-11-01T10:00:00.000Z',
    author: null,
    featuredImage: null,
    category: null,
    readingMinutes: 1,
  })
  const listing: RenderListing = {
    items: [item(1), item(2)],
    page: 2,
    totalPages: 3,
    totalItems: 25,
    basePath: '/category/travel',
    title: 'Travel <places>',
    kicker: 'Categories',
    description: 'Going <away>',
    query: null,
  }
  const site = { title: 'Notes', tagline: '', menus: {}, year: 2026, locale: 'en', timeZone: 'UTC' }
  const drawn = (node: AstNode, options: Partial<RenderOptions> = {}) =>
    renderAst(doc(node), { site, post, listing, ...options })

  test('the post’s title, details, picture and words', () => {
    expect(drawn({ type: 'postTitle', attrs: { level: 2, align: 'center' } })).toBe(
      '<h2 class="of-post-title of-align-center">Hello &lt;world&gt;</h2>',
    )
    expect(drawn({ type: 'postMeta', attrs: { updated: true } })).toBe(
      '<p class="of-post-meta"><time datetime="2026-11-03T10:00:00.000Z">November 3, 2026</time><span class="of-post-meta__sep" aria-hidden="true">·</span><span>Updated <time datetime="2026-11-05T10:00:00.000Z">November 5, 2026</time></span><span class="of-post-meta__sep" aria-hidden="true">·</span><a href="/author/01J0000000000000000000000A" rel="author">Ada</a><span class="of-post-meta__sep" aria-hidden="true">·</span><span>4 min read</span></p>',
    )
    expect(
      drawn({ type: 'postMeta', attrs: { date: false, author: false, readingTime: false } }),
    ).toBe('')
    expect(drawn({ type: 'postImage' })).toContain(
      '<img src="/media/cover.jpg" alt="A &lt;cover&gt;"',
    )
    expect(drawn({ type: 'postImage' }, { post: { ...post, featuredImage: null } })).toBe('')
    expect(drawn({ type: 'postContent' })).toBe(
      '<div class="of-post-content"><h2 id="first">First</h2><p>Words.</p></div>',
    )
  })

  test('its categories and tags, a table of contents, and links to share it', () => {
    const tags = drawn({ type: 'postTerms', attrs: { taxonomy: 'tag' } })
    expect(tags).toBe(
      '<p class="of-post-terms"><a class="of-post-terms__term" href="/tag/sea" rel="tag">Sea &lt;side&gt;</a></p>',
    )
    expect(drawn({ type: 'postTerms' })).toContain('/category/travel')
    expect(drawn({ type: 'postTerms', attrs: { taxonomy: 'genre' } })).toBe('')

    const toc = drawn({ type: 'tableOfContents' })
    expect(toc).toContain('<nav class="of-toc" aria-label="Contents">')
    expect(toc).toContain('<a href="#inner">Inner &lt;b&gt;</a>')
    expect(toc).not.toContain('#deep')
    expect(drawn({ type: 'tableOfContents', attrs: { depth: 4 } })).toContain('#deep')
    // One heading is no reason for a table of contents.
    expect(
      drawn(
        { type: 'tableOfContents' },
        { post: { ...post, headings: [post.headings[0] as PostHeading] } },
      ),
    ).toBe('')

    const share = drawn({ type: 'shareLinks', attrs: { networks: ['x', 'email', 'myspace'] } })
    expect(share).toContain(
      'href="https://x.com/intent/post?url=https%3A%2F%2Fnotes.example%2F2026%2F11%2Fhello&amp;text=Hello%20%3Cworld%3E"',
    )
    expect(share).toContain('target="_blank" rel="noopener noreferrer"')
    expect(share).toContain(
      'href="mailto:?subject=Hello%20%3Cworld%3E&amp;body=https%3A%2F%2Fnotes.example%2F2026%2F11%2Fhello" aria-label="Share by email"',
    )
    expect(share.match(/<li>/g)).toHaveLength(2)
    expect(drawn({ type: 'shareLinks' }, { post: { ...post, url: null } })).toBe('')
  })

  test('without a post to draw, a post’s elements draw nothing', () => {
    for (const type of [
      'postTitle',
      'postMeta',
      'postImage',
      'postContent',
      'postTerms',
      'tableOfContents',
      'shareLinks',
    ]) {
      expect(renderAst(doc({ type }))).toBe('')
    }
  })

  test('a list’s title, its posts as cards, and links to its other pages', () => {
    expect(drawn({ type: 'archiveTitle' })).toBe(
      '<header class="of-archive-title"><p class="of-archive-title__kicker">Categories</p><h1>Travel &lt;places&gt;<span class="of-archive-title__page"> · Page 2</span></h1><p class="of-archive-title__description">Going &lt;away&gt;</p></header>',
    )
    const cards = drawn({
      type: 'postList',
      attrs: { source: 'listing', columns: 2, showExcerpt: false },
    })
    expect(cards).toStartWith('<div class="of-posts of-posts--grid" style="--of-posts-columns:2">')
    expect(cards).toContain(
      '<h3 class="of-post-card__title"><a href="/2026/11/post-1">Post &lt;1&gt;</a></h3>',
    )
    expect(cards).not.toContain('About 1')
    expect(
      drawn(
        { type: 'postList', attrs: { source: 'listing' } },
        { listing: { ...listing, items: [] } },
      ),
    ).toBe('<p class="of-posts__empty">Nothing has been published here yet.</p>')
    const pages = drawn({ type: 'pagination' })
    expect(pages).toContain(
      '<a class="of-pagination__step" href="/category/travel" rel="prev">Newer</a>',
    )
    expect(pages).toContain(
      '<a class="of-pagination__page" href="/category/travel/page/2" aria-current="page">2</a>',
    )
    expect(pages).toContain('href="/category/travel/page/3" rel="next">Older</a>')
    expect(drawn({ type: 'pagination' }, { listing: { ...listing, totalPages: 1 } })).toBe('')
  })

  test('the latest or related posts come from the lists the server fetched, by their key', () => {
    const node = { type: 'postList', attrs: { source: 'related', count: 2, layout: 'list' } }
    expect(postListKey(node.attrs)).toBe('related:2')
    expect(postListKey({ source: 'listing', count: 9 })).toBe('listing')
    expect(postListKey({ count: 99 })).toBe('recent:3')
    expect(drawn(node, { lists: { 'related:2': [item(7)] } })).toContain('of-posts--list')
    expect(drawn(node, { lists: {} })).toBe('')
    expect(
      postListsOf(
        doc(
          section({}, node, { type: 'postList', attrs: { source: 'listing' } }),
          { type: 'postList', attrs: { source: 'recent', count: 4 } },
          node,
        ),
      ),
    ).toEqual([
      { key: 'related:2', source: 'related', count: 2 },
      { key: 'recent:4', source: 'recent', count: 4 },
    ])
  })

  test('a search box goes to the search, with what was searched for in it', () => {
    expect(renderAst(doc({ type: 'searchForm', attrs: { label: 'Find <it>' } }))).toBe(
      '<form class="of-search" role="search" action="/search" method="get"><input class="of-search__input" type="search" name="q" aria-label="Search the site" maxlength="100"><button class="of-search__button" type="submit">Find &lt;it&gt;</button></form>',
    )
    expect(
      drawn({ type: 'searchForm' }, { listing: { ...listing, query: 'sea "side"' } }),
    ).toContain('value="sea &quot;side&quot;"')
  })

  test('headings get anchors, unique on the page, reported in order; saved sections’ don’t', () => {
    const headings: PostHeading[] = []
    const heading = (level: number, words: string): AstNode => ({
      type: 'heading',
      attrs: { level },
      content: [text(words)],
    })
    const html = renderAst(
      doc(
        heading(2, 'Café & crème'),
        heading(3, 'Café & crème'),
        heading(2, 'Content'),
        heading(2, '!!!'),
      ),
      { headingIds: true, onHeading: (each) => headings.push(each) },
    )
    expect(headings).toEqual([
      { level: 2, text: 'Café & crème', id: 'cafe-creme' },
      { level: 3, text: 'Café & crème', id: 'cafe-creme-2' },
      // The theme's own `#content` is taken.
      { level: 2, text: 'Content', id: 'content-2' },
      { level: 2, text: '!!!', id: 'section' },
    ])
    expect(html).toContain('<h2 id="cafe-creme">')
    expect(renderAst(doc(heading(2, 'No anchor')))).toBe('<h2>No anchor</h2>')
  })

  test('reading time counts words, a minute at least', () => {
    expect(readingMinutesOf('<p>One two</p>')).toBe(1)
    expect(readingMinutesOf(`<p>${'word '.repeat(450)}</p>`)).toBe(3)
    expect(readingMinutesOf('<p>&amp; &lt;</p>')).toBe(1)
  })
})

describe('forms', () => {
  const form = (...content: AstNode[]): AstNode => ({
    type: 'form',
    attrs: { formId: 'abcdefghij012345', name: 'Contact', submitLabel: 'Send <it>' },
    content,
  })
  const field = (name: string, kind: string, extra: Record<string, unknown> = {}): AstNode => ({
    type: 'formField',
    attrs: { name, kind, label: `Your <${name}>`, ...extra },
  })

  test('post to the site, with the form named, a trap for bots, and its two notes', () => {
    const out = html(
      form(field('who', 'text', { required: true, placeholder: 'Ada', help: 'As <you> like' })),
    )
    expect(out).toStartWith(
      '<form class="of-form" id="of-form-abcdefghij012345" method="post" action="/api/forms/submit" enctype="multipart/form-data" data-of-form=""><input type="hidden" name="of_form" value="abcdefghij012345"><div class="of-form__trap" aria-hidden="true">',
    )
    expect(out).toContain(
      '<label class="of-form__label" for="of-form-abcdefghij012345-who">Your &lt;who&gt;<span class="of-form__required" aria-hidden="true"> *</span></label><input id="of-form-abcdefghij012345-who" name="who" required="" aria-describedby="of-form-abcdefghij012345-who-help of-form-abcdefghij012345-who-error" type="text" maxlength="500" placeholder="Ada">',
    )
    expect(out).toContain(
      '<p class="of-form__help" id="of-form-abcdefghij012345-who-help">As &lt;you&gt; like</p>',
    )
    // The names the server reads, so a bot filling in the trap is recognised.
    expect(out).toContain(`<input type="hidden" name="${FORM_ID_FIELD}" value="abcdefghij012345">`)
    expect(out).toContain(
      `<input type="text" name="${FORM_TRAP_FIELD}" tabindex="-1" autocomplete="off">`,
    )
    expect(FORM_TRAP_FIELD).toBe('of_website')
    expect(out).toContain('>Send &lt;it&gt;</button>')
    expect(out).toContain('id="of-form-abcdefghij012345-sent"')
    expect(out).toContain('id="of-form-abcdefghij012345-failed"')
  })

  test('each kind of question is its own control, choices named once', () => {
    const out = html(
      form(
        field('mail', 'email'),
        field('phone', 'phone'),
        field('count', 'number'),
        field('day', 'date'),
        field('note', 'textarea'),
        field('topic', 'select', { options: ['Sales', 'A & B'] }),
        field('size', 'radio', { options: ['S', 'M'], required: true }),
        field('extras', 'checkboxes', { options: ['Card'], required: true }),
        field('agree', 'checkbox'),
        field('photo', 'file'),
      ),
    )
    expect(out).toContain('type="email" maxlength="500" autocomplete="email"')
    expect(out).toContain('type="tel" maxlength="500" autocomplete="tel"')
    expect(out).toContain('type="number" step="any"')
    expect(out).toContain('type="date">')
    expect(out).toContain(
      '<textarea id="of-form-abcdefghij012345-note" name="note" aria-describedby="of-form-abcdefghij012345-note-error" rows="5" maxlength="5000"></textarea>',
    )
    expect(out).toContain(
      '<option value="">Choose…</option><option value="Sales">Sales</option><option value="A &amp; B">A &amp; B</option>',
    )
    expect(out).toContain('<legend class="of-form__label">Your &lt;size&gt;')
    expect(out).toContain(
      '<input type="radio" name="size" value="S" id="of-form-abcdefghij012345-size" required="">',
    )
    // A set of checkboxes can't require one in HTML; the server checks.
    expect(out).toContain(
      '<input type="checkbox" name="extras" value="Card" id="of-form-abcdefghij012345-extras">',
    )
    expect(out).toContain('type="checkbox" value="yes"> Your &lt;agree&gt;</label>')
    expect(out).toContain(
      'type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"',
    )
  })

  test('a form without a proper id is nothing, and a field draws alone only in the builder', () => {
    expect(html({ type: 'form', attrs: { formId: 'x' }, content: [field('who', 'text')] })).toBe('')
    expect(html(field('who', 'text'))).toBe('')
    expect(renderAst(doc(field('who', 'text')), { device: 'desktop' })).toContain(
      'id="of-field-who"',
    )
  })

  test('blocks.css shows the notes when the address points at them', () => {
    const css = readFileSync(new URL('../styles/blocks.css', import.meta.url), 'utf8')
    expect(css).toContain('.of-form__sent:target')
    expect(css).toContain('.of-form__trap')
  })
})

describe('widgets', () => {
  const one = (node: AstNode) => renderAst(doc(node))

  test('a counter writes plain digits to count up to, with what goes around it', () => {
    const html = one({
      type: 'counter',
      attrs: { value: 1250, prefix: '$', suffix: '+', label: 'Raised <so far>' },
    })
    expect(html).toContain('data-of-count="1250"')
    expect(html).toContain('$<span class="of-counter__value" data-of-count="1250">1250</span>+')
    expect(html).toContain('Raised &lt;so far&gt;')
    // A value that isn't a number counts to nothing rather than breaking the page.
    expect(one({ type: 'counter', attrs: { value: 'lots' } })).toContain('data-of-count="0"')
  })

  test('a progress bar is a labelled progressbar, kept between 0 and 100', () => {
    const html = one({ type: 'progressBar', attrs: { label: 'Design', percent: 140 } })
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="100"')
    expect(html).toContain('--of-progress:100%')
    expect(html).toContain('aria-label="Design"')
  })

  test('a notice has its tone and icon, and says nothing when it has no words', () => {
    const html = one({ type: 'notice', attrs: { tone: 'warning', title: 'Closed', text: 'Today' } })
    expect(html).toContain('of-notice--warning')
    expect(html).toContain('role="note"')
    expect(html).toContain('<svg')
    expect(one({ type: 'notice', attrs: { tone: 'bogus', title: 'Hi' } })).toContain(
      'of-notice--info',
    )
    expect(one({ type: 'notice', attrs: {} })).toBe('')
  })

  test('a rating is read out as a score, in halves, out of five', () => {
    const html = one({ type: 'rating', attrs: { value: 4.3, label: 'Our guests' } })
    expect(html).toContain('aria-label="4.5 out of 5"')
    expect(html).toContain('--of-rating:90%')
    expect(html).toContain('Our guests')
    expect(one({ type: 'rating', attrs: { value: 9 } })).toContain('aria-label="5 out of 5"')
  })

  test('an icon box links only to safe addresses, and has a heading', () => {
    const html = one({
      type: 'iconBox',
      attrs: {
        icon: 'truck',
        title: 'Fast',
        text: 'Next day',
        href: '/shipping',
        layout: 'beside',
      },
    })
    expect(html).toContain('of-icon-box--beside')
    expect(html).toContain('<h3 class="of-icon-box__title">Fast</h3>')
    expect(html).toContain('href="/shipping"')
    expect(html).toContain('Find out more')
    const unsafe = one({ type: 'iconBox', attrs: { icon: 'nope', href: 'javascript:alert(1)' } })
    expect(unsafe).not.toContain('javascript')
    expect(unsafe).not.toContain('<a ')
  })
})

describe('motion', () => {
  test('hover effects and the newer animations are written as classes on the site', () => {
    const html = renderAst(
      doc({
        type: 'paragraph',
        attrs: { design: { animation: 'slide-start', hover: 'lift' } },
        content: [{ type: 'text', text: 'Hi' }],
      }),
    )
    expect(html).toContain('of-anim--slide-start')
    expect(html).toContain('of-hover--lift')
    // Only values on the lists.
    const bad = renderAst(
      doc({
        type: 'paragraph',
        attrs: { design: { animation: 'spin', hover: 'explode' } },
        content: [{ type: 'text', text: 'Hi' }],
      }),
    )
    expect(bad).not.toContain('of-anim')
    expect(bad).not.toContain('of-hover')
  })
})

describe('styles of an element’s own, past the theme’s steps', () => {
  const styled = (design: unknown) =>
    renderAst({
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { design }, content: [{ type: 'text', text: 'Hi' }] }],
    })

  test('lengths, opacity, a gradient and corners are classes and custom properties, never CSS text', () => {
    const html = styled({
      base: {
        paddingTop: '24px',
        width: '50%',
        minHeight: '40vh',
        opacity: '80',
        gradient: '135,#AA0000,#0000bb',
        cornerTopStart: 'full',
        cornerBottomEnd: '1.5rem',
        radius: 'large',
      },
      phone: { paddingTop: '8px' },
    })
    for (const part of [
      'of-d-pt',
      'of-d-wd',
      'of-d-mh',
      'of-d-op',
      'of-d-gr',
      'of-d-c1',
      'of-d-c3',
      'of-d-br',
      'of-d-pt-p',
    ]) {
      expect(html).toContain(part)
    }
    for (const declaration of [
      '--of-d-pt:24px',
      '--of-d-wd:50%',
      '--of-d-mh:40vh',
      '--of-d-op:0.8',
      '--of-d-gr:linear-gradient(135deg, #aa0000, #0000bb)',
      '--of-d-c1:9999px',
      '--of-d-c3:1.5rem',
      '--of-d-br:var(--of-radius-large)',
      '--of-d-pt-p:8px',
    ]) {
      expect(html).toContain(declaration)
    }
  })

  test('anything that isn’t a checked length, colour or number reaches the page as nothing', () => {
    const html = styled({
      base: {
        paddingTop: '1px;background:url(//evil.example)',
        width: 'calc(100% - 1px)',
        opacity: '9e9',
        gradient: 'url(//evil.example/x.png)',
        cornerTopEnd: 'expression(alert(1))',
      },
      whenHovered: { background: 'url(x)', paddingTop: '30px' },
    })
    expect(html).toBe('<p>Hi</p>')
    expect(html).not.toContain('evil')
  })

  test('hover styles are classes for the website, and the builder’s one device doesn’t show them', () => {
    const design = { whenHovered: { background: '#FF0000', opacity: '70', shadow: 'large' } }
    const html = styled(design)
    expect(html).toContain('class="of-d-bg-h of-d-sh-h of-d-op-h of-hv"')
    expect(html).toContain('--of-d-bg-h:#ff0000')
    expect(html).toContain('--of-d-on-h:')
    expect(html).toContain('--of-d-op-h:0.7')
    const canvas = designPresentation({ design }, 'desktop')
    expect(canvas.classNames).toEqual([])
    expect(canvas.style).toEqual({})
  })

  test('the stylesheet applies each, on each device, and hover only where there is a pointer', () => {
    const css = readFileSync(join(import.meta.dir, '../styles/blocks.css'), 'utf8')
    for (const code of ['wd', 'mh', 'op', 'gr', 'c1', 'c2', 'c3', 'c4']) {
      for (const suffix of ['', '-t', '-p']) {
        expect(css).toContain(`.of-d-${code}${suffix} {`)
      }
    }
    expect(css).toContain('@media (hover: hover) {\n  .of-d-tc-h:hover')
    // A phone's rules come after a tablet's, so the phone's win where both apply.
    expect(css.indexOf('.of-d-wd-t {')).toBeLessThan(css.indexOf('.of-d-wd-p {'))
  })
})
