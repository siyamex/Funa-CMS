import { describe, expect, test } from 'bun:test'
import {
  inlineFromElement,
  isKeptLink,
  isTextEditable,
  richFromElement,
} from '../src/editor-v2/inline-text'

const el = (html: string, tag = 'div') => {
  const element = document.createElement(tag)
  element.innerHTML = html
  return element
}
const t = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({
  type: 'text',
  text,
  ...(marks ? { marks } : {}),
})

describe('reading typed text back', () => {
  test('plain words are one run of text', () => {
    expect(inlineFromElement(el('Hello there'))).toEqual([t('Hello there')])
    expect(inlineFromElement(el(''))).toEqual([])
  })

  test('bold, italic and underline, in whichever tag the browser used, nested or not', () => {
    expect(
      inlineFromElement(el('a <b>b</b> <strong>c</strong> <i>d</i> <em>e</em> <u>f</u>')),
    ).toEqual([
      t('a '),
      t('b', [{ type: 'bold' }]),
      t(' '),
      t('c', [{ type: 'bold' }]),
      t(' '),
      t('d', [{ type: 'italic' }]),
      t(' '),
      t('e', [{ type: 'italic' }]),
      t(' '),
      t('f', [{ type: 'underline' }]),
    ])
    // Bold and italic together, either way round, make the same marks in the same order.
    const a = inlineFromElement(el('<b><i>x</i></b>'))
    const b = inlineFromElement(el('<i><b>x</b></i>'))
    expect(a).toEqual([t('x', [{ type: 'bold' }, { type: 'italic' }])])
    expect(b).toEqual(a)
    // The same words with the same marks are joined, wherever the browser split them.
    expect(inlineFromElement(el('<b>a</b><b>b</b>'))).toEqual([t('ab', [{ type: 'bold' }])])
  })

  test('links keep safe addresses, and a link opening in a new tab says so', () => {
    expect(inlineFromElement(el('<a href=" https://example.com/x ">go</a>'))).toEqual([
      t('go', [{ type: 'link', attrs: { href: 'https://example.com/x' } }]),
    ])
    expect(inlineFromElement(el('<a href="/about" target="_blank">about</a>'))).toEqual([
      t('about', [{ type: 'link', attrs: { href: '/about', target: '_blank' } }]),
    ])
    expect(inlineFromElement(el('<b><a href="mailto:a@b.co">mail</a></b>'))).toEqual([
      t('mail', [{ type: 'bold' }, { type: 'link', attrs: { href: 'mailto:a@b.co' } }]),
    ])
  })

  test('an unsafe or empty link loses the link and keeps its words', () => {
    for (const href of [
      'javascript:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      '',
    ]) {
      expect(inlineFromElement(el(`<a href="${href}">words</a>`))).toEqual([t('words')])
    }
    expect(inlineFromElement(el('<a>no address</a>'))).toEqual([t('no address')])
    expect(isKeptLink('https://a.example')).toBe(true)
    expect(isKeptLink('  ')).toBe(false)
    expect(isKeptLink('javascript:x')).toBe(false)
  })

  test('what a browser or a paste adds is dropped, and the words stay', () => {
    const messy = el(
      '<span style="color:red;font-family:Calibri" class="MsoNormal">Pasted</span> <font size="7">text</font><script>alert(1)</script><div>from Word</div>',
    )
    const out = inlineFromElement(messy)
    expect(out.map((node) => node.type)).toEqual(['text'])
    expect(JSON.stringify(out)).not.toContain('style')
    expect(out[0]?.text).toBe('Pasted textfrom Word')
    expect(JSON.stringify(out)).not.toContain('alert')
    expect(out[0]?.marks).toBeUndefined()
  })

  test('line breaks are kept between words, but not the one a browser leaves at the end', () => {
    expect(inlineFromElement(el('one<br>two'))).toEqual([t('one'), { type: 'hardBreak' }, t('two')])
    expect(inlineFromElement(el('one<br>'))).toEqual([t('one')])
    expect(inlineFromElement(el('<br>'))).toEqual([])
  })

  test('no-break spaces and zero-width marks become ordinary spaces and nothing', () => {
    expect(inlineFromElement(el('a&nbsp;b​'))).toEqual([t('a b')])
  })

  test('words in Thaana, Arabic and other scripts come through whole', () => {
    expect(inlineFromElement(el('ދިވެހި <b>ޚަބަރު</b>'))).toEqual([
      t('ދިވެހި '),
      t('ޚަބަރު', [{ type: 'bold' }]),
    ])
  })
})

describe('blocks', () => {
  test('headings and paragraphs hold inline words; a quote holds paragraphs', () => {
    expect(richFromElement('heading', el('A <i>title</i>', 'h2'))).toEqual([
      t('A '),
      t('title', [{ type: 'italic' }]),
    ])
    expect(richFromElement('paragraph', el('Words', 'p'))).toEqual([t('Words')])
    expect(richFromElement('blockquote', el('<p>First</p><p>Second</p>', 'blockquote'))).toEqual([
      { type: 'paragraph', content: [t('First')] },
      { type: 'paragraph', content: [t('Second')] },
    ])
  })

  test('a quote the browser filled with plain text and divs is read as paragraphs', () => {
    expect(richFromElement('blockquote', el('First<div>Second</div>', 'blockquote'))).toEqual([
      { type: 'paragraph', content: [t('First')] },
      { type: 'paragraph', content: [t('Second')] },
    ])
    expect(richFromElement('blockquote', el('', 'blockquote'))).toEqual([{ type: 'paragraph' }])
  })

  test('lists keep their items, with or without paragraphs inside, and lists inside items', () => {
    const items = richFromElement(
      'bulletList',
      el('<li><p>One</p></li><li>Two <b>bold</b></li><li>Three<ol><li>Nested</li></ol></li>', 'ul'),
    )
    expect(items).toEqual([
      { type: 'listItem', content: [{ type: 'paragraph', content: [t('One')] }] },
      {
        type: 'listItem',
        content: [{ type: 'paragraph', content: [t('Two '), t('bold', [{ type: 'bold' }])] }],
      },
      {
        type: 'listItem',
        content: [
          { type: 'paragraph', content: [t('Three')] },
          {
            type: 'orderedList',
            content: [
              { type: 'listItem', content: [{ type: 'paragraph', content: [t('Nested')] }] },
            ],
          },
        ],
      },
    ])
    // A list emptied of every item keeps one empty item, which a list must have.
    expect(richFromElement('orderedList', el('', 'ol'))).toEqual([
      { type: 'listItem', content: [{ type: 'paragraph' }] },
    ])
  })

  test('which blocks are edited on the canvas', () => {
    for (const type of ['heading', 'paragraph', 'blockquote', 'bulletList', 'orderedList']) {
      expect(isTextEditable(type)).toBe(true)
    }
    for (const type of ['codeBlock', 'table', 'image', 'section'])
      expect(isTextEditable(type)).toBe(false)
    expect(richFromElement('codeBlock', el('x', 'pre'))).toBeNull()
  })
})
