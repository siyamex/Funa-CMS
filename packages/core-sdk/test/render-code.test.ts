import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import { designPresentation, renderAst, searchTextOf } from '../src'

/** HTML elements, drawn in a sandboxed frame, and entrance animations, as classes the site's CSS uses. */
const doc = (...content: AstNode[]): AstDoc => ({ type: 'doc', content })
const html = (attrs: Record<string, unknown>): AstNode => ({ type: 'html', attrs })

describe('an HTML element', () => {
  test('runs its code in a frame of its own, never with the page’s origin', () => {
    const out = renderAst(
      doc(
        html({
          code: '<p class="x">Hi & "bye"</p><script>go()</script>',
          height: 480,
          title: 'Booking',
        }),
      ),
    )
    expect(out).toBe(
      '<div class="of-html" style="--of-html-height:480px"><iframe srcdoc="&lt;p class=&quot;x&quot;&gt;Hi &amp; &quot;bye&quot;&lt;/p&gt;&lt;script&gt;go()&lt;/script&gt;" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" title="Booking" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>',
    )
    expect(out).not.toContain('allow-same-origin')
    expect(out).not.toContain('<script>')
  })

  test('a height out of bounds, or none, is the default; a missing name is a plain one', () => {
    for (const height of [10, 5000, 'tall', 300.5, undefined]) {
      expect(renderAst(doc(html({ code: '<b>x</b>', height })))).toContain(
        'style="--of-html-height:300px"',
      )
    }
    expect(renderAst(doc(html({ code: '<b>x</b>' })))).toContain('title="Embedded content"')
  })

  test('with no code, or too much, it draws nothing', () => {
    expect(renderAst(doc(html({ code: '   ' })))).toBe('')
    expect(renderAst(doc(html({ code: 42 })))).toBe('')
    expect(renderAst(doc(html({ code: `<b>${'x'.repeat(50_000)}</b>` })))).toBe('')
  })

  test('the page builder shows the code, without running it', () => {
    const out = renderAst(doc(html({ code: '<script>go()</script>' })), { device: 'desktop' })
    expect(out).toBe(
      '<div class="of-html of-html--code"><pre>&lt;script&gt;go()&lt;/script&gt;</pre></div>',
    )
  })

  test('takes a design like any element', () => {
    const out = renderAst(
      doc(html({ code: '<b>x</b>', design: { base: { radius: 'large' }, animation: 'rise' } })),
    )
    expect(out).toContain('class="of-html of-d-br of-anim of-anim--rise"')
  })
})

describe('an entrance animation', () => {
  test('is written as classes on the site', () => {
    expect(designPresentation({ design: { animation: 'fade' } }).classNames).toEqual([
      'of-anim',
      'of-anim--fade',
    ])
    const out = renderAst(
      doc(
        {
          type: 'paragraph',
          attrs: { design: { animation: 'zoom' } },
          content: [{ type: 'text', text: 'Hi' }],
        },
        { type: 'section', attrs: { design: { animation: 'rise' } }, content: [] },
      ),
    )
    expect(out).toContain('<p class="of-anim of-anim--zoom">Hi</p>')
    expect(out).toContain('of-section of-section--contained of-pad-medium of-anim of-anim--rise')
  })

  test('isn’t shown in the page builder, which shows everything where it ends up', () => {
    expect(designPresentation({ design: { animation: 'fade' } }, 'desktop').classNames).toEqual([])
  })

  test('one not on the list is dropped', () => {
    expect(designPresentation({ design: { animation: 'spin' } }).classNames).toEqual([])
  })

  test('the stylesheet hides it only once the script is ready, and never for less motion', () => {
    const css = readFileSync(new URL('../styles/blocks.css', import.meta.url), 'utf8')
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'))
    expect(block).toContain('.of-anim-ready .of-anim:not(.is-in)')
    // Nowhere else is an element hidden for its animation.
    expect(
      css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)')),
    ).not.toContain('.of-anim')
    expect(css).toContain('@media print')
  })
})

describe('a post’s words, for search', () => {
  test('leave out tags and attributes, and bring back escaped characters', () => {
    expect(
      searchTextOf(
        '<section class="of-section of-pad-large"><p>Fish &amp; chips&nbsp;by the <a href="/harbour">sea</a></p><p>Caf&#233; &#x2014; &quot;open&quot;</p></section>',
      ),
    ).toBe('Fish & chips by the sea Café — "open"')
  })

  test('a tag ends a word; nothing but markup is nothing', () => {
    expect(searchTextOf('<p>one</p><p>two</p>')).toBe('one two')
    expect(searchTextOf('<div class="x"><img src="a.png" alt=""></div>')).toBe('')
    // Not characters at all, so they're left as space.
    expect(searchTextOf('a&#0;b &#xD800; c &#99999999; d')).toBe('a b c d')
    expect(searchTextOf('&unknown; stays')).toBe('&unknown; stays')
  })

  test('an HTML element’s code is an attribute, so none of it is searched', () => {
    const html = renderAst({
      type: 'doc',
      content: [{ type: 'html', attrs: { code: '<p>secret widget words</p>' } }],
    })
    expect(searchTextOf(html)).toBe('')
  })
})
