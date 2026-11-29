import { afterEach, describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode } from '@funa-cms/shared'
import { Editor } from '@tiptap/react'
import { contentExtensions } from '../src/editor/extensions'

/**
 * A page laid out in the page builder, opened in the text editor. ProseMirror drops what its schema
 * doesn't know, so these check that every layout block and setting comes back out exactly as it went
 * in, both as the editor's own document and through copying and pasting as HTML.
 */

const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

const open = (content: unknown) => {
  const editor = new Editor({ extensions: contentExtensions(''), content: content as never })
  editors.push(editor)
  return editor
}

/** The editor fills in every attribute it knows; those left at nothing mean the same as absent. */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls)
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== null)
      .map(([key, child]) => [key, withoutNulls(child)])
    const object = Object.fromEntries(entries) as Record<string, unknown>
    if (object['attrs'] && Object.keys(object['attrs'] as object).length === 0)
      delete object['attrs']
    return object
  }
  return value
}

const paragraph = (text: string, attrs?: Record<string, unknown>): AstNode => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  content: [{ type: 'text', text }],
})

const designed = {
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: {
        width: 'wide',
        padding: 'large',
        minHeight: 'half',
        align: 'center',
        anchor: 'welcome',
        backgroundSrc: '/media/hero.jpg',
        backgroundMediaId: '01J0000000000000000000000A',
        overlay: 40,
        design: { base: { paddingTop: 'xlarge' }, phone: { paddingTop: 'small' } },
      },
      content: [
        {
          type: 'heading',
          attrs: {
            level: 2,
            align: 'center',
            design: { base: { fontSize: 'huge' }, tablet: { fontSize: 'xlarge' } },
          },
          content: [{ type: 'text', text: 'Hello' }],
        },
        paragraph('Welcome in.', {
          align: 'center',
          design: { base: { textColor: '#336699' }, hidden: ['phone'] },
        }),
        {
          type: 'buttons',
          attrs: { align: 'center' },
          content: [
            {
              type: 'button',
              attrs: {
                label: 'Start',
                href: '/start',
                style: 'primary',
                size: 'large',
                design: { base: { radius: 'full' } },
              },
            },
            {
              type: 'button',
              attrs: {
                label: 'Docs',
                href: 'https://docs.example',
                style: 'outline',
                newTab: true,
              },
            },
          ],
        },
      ],
    },
    {
      type: 'section',
      attrs: { background: '#ffee00' },
      content: [
        {
          type: 'columns',
          attrs: { gap: 'large', stackOn: 'tablet', verticalAlign: 'center' },
          content: [
            {
              type: 'column',
              attrs: { width: 40, design: { base: { background: 'surface' } } },
              content: [paragraph('Left')],
            },
            {
              type: 'column',
              content: [paragraph('Right'), { type: 'spacer', attrs: { size: 'small' } }],
            },
          ],
        },
        {
          type: 'gallery',
          attrs: { columns: 4, gap: 'small', lightbox: true },
          content: [
            {
              type: 'image',
              attrs: { src: '/a.png', alt: 'A', mediaId: '01J0000000000000000000000B' },
            },
            {
              type: 'image',
              attrs: { src: '/b.png', alt: 'B', design: { base: { shadow: 'small' } } },
            },
          ],
        },
        {
          type: 'embed',
          attrs: {
            provider: 'youtube',
            id: 'dQw4w9WgXcQ',
            title: 'A song',
            design: { hidden: ['desktop'] },
          },
        },
      ],
    },
    {
      // A header's own elements, drawn with the site's details.
      type: 'section',
      attrs: { width: 'wide', padding: 'small' },
      content: [
        {
          type: 'siteTitle',
          attrs: { tagline: true, align: 'center', design: { base: { fontSize: 'large' } } },
        },
        {
          type: 'siteMenu',
          attrs: { menu: 'footer', layout: 'column', label: 'More', align: 'end' },
        },
        { type: 'copyright', attrs: { text: 'All rights reserved.', align: 'center' } },
      ],
    },
    { type: 'savedSection', attrs: { ref: '01J00000000000000000000SAV' } },
    {
      // The blog's templates.
      type: 'section',
      content: [
        { type: 'postTitle', attrs: { level: 2, align: 'center' } },
        {
          type: 'postMeta',
          attrs: { date: true, updated: true, author: false, readingTime: true },
        },
        { type: 'postImage', attrs: { design: { base: { radius: 'large' } } } },
        { type: 'postContent' },
        { type: 'postTerms', attrs: { taxonomy: 'tag' } },
        { type: 'tableOfContents', attrs: { depth: 2, title: 'In this post' } },
        { type: 'shareLinks', attrs: { networks: ['x', 'email'], size: 'small', shape: 'circle' } },
        {
          type: 'postList',
          attrs: { source: 'related', count: 4, layout: 'grid', columns: 2, showImage: false },
        },
        { type: 'archiveTitle', attrs: { level: 1 } },
        { type: 'pagination', attrs: { align: 'center' } },
        { type: 'searchForm', attrs: { label: 'Find', placeholder: 'Words' } },
        {
          type: 'form',
          attrs: {
            formId: 'abcdefghij012345',
            name: 'Contact',
            submitLabel: 'Go',
            successMessage: 'Thanks',
          },
          content: [
            {
              type: 'formField',
              attrs: {
                name: 'topic',
                kind: 'select',
                label: 'Topic',
                required: true,
                options: ['Sales', 'Help'],
                help: 'Pick one',
              },
            },
            {
              type: 'formField',
              attrs: { name: 'who', kind: 'text', label: 'Name', placeholder: 'Ada' },
            },
          ],
        },
      ],
    },
    {
      // The interactive elements.
      type: 'section',
      content: [
        {
          type: 'tabs',
          attrs: { headingLevel: 2 },
          content: [
            { type: 'tab', attrs: { label: 'Prices' }, content: [paragraph('Cheap.')] },
            { type: 'tab', attrs: { label: 'Hours' }, content: [paragraph('Nine to five.')] },
          ],
        },
        {
          type: 'accordion',
          attrs: { single: true, design: { base: { marginTop: 'large' } } },
          content: [
            {
              type: 'accordionItem',
              attrs: { label: 'Why?', open: true },
              content: [paragraph('Because.')],
            },
          ],
        },
        {
          type: 'slider',
          attrs: { aspect: 'square', label: 'Rooms' },
          content: [{ type: 'image', attrs: { src: '/r.png', alt: 'A room' } }],
        },
        { type: 'icon', attrs: { name: 'heart', size: 'large', label: 'Love', align: 'center' } },
        {
          type: 'socialLinks',
          attrs: {
            links: [
              { network: 'instagram', url: 'https://instagram.com/us' },
              { network: 'email', url: 'mailto:hi@example.com' },
            ],
            size: 'small',
            shape: 'circle',
          },
        },
        {
          type: 'map',
          attrs: { lat: 51.5072, lon: -0.1276, zoom: 14, title: 'Shop', height: 'large' },
        },
        {
          type: 'audio',
          attrs: { src: '/media/talk.mp3', mediaId: '01J0000000000000000000000C', title: 'Talk' },
        },
      ],
    },
  ],
}

describe('the text editor and page builder layouts', () => {
  test('keep every block and setting through the editor', () => {
    expect(withoutNulls(open(designed).getJSON())).toEqual(designed)
  })

  test('keep them through copying and pasting as HTML', () => {
    const html = open(designed).getHTML()
    expect(withoutNulls(open(html).getJSON())).toEqual(designed)
  })

  test('text inside a section can still be edited', () => {
    const editor = open(designed)
    // Into the section's first heading, after "Hello".
    let position = -1
    editor.state.doc.descendants((node, pos) => {
      if (position === -1 && node.isText && node.text === 'Hello') position = pos + node.nodeSize
    })
    editor.chain().setTextSelection(position).insertContent(', world').run()
    const json = editor.getJSON() as AstDoc
    const heading = json.content[0]?.content?.[0]?.content?.[0]
    expect(heading?.text).toBe('Hello, world')
    expect(json.content[0]?.attrs).toMatchObject({ width: 'wide', anchor: 'welcome' })
  })

  test('in the page builder, a block being typed in shows its styles for the device previewed', () => {
    const editor = new Editor({
      extensions: contentExtensions('', { trailingParagraph: false, device: 'tablet' }),
      content: {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: {
              level: 2,
              design: { base: { fontSize: 'huge' }, tablet: { fontSize: 'xlarge' } },
            },
            content: [{ type: 'text', text: 'Hi' }],
          },
        ],
      } as never,
    })
    editors.push(editor)
    const heading = editor.view.dom.querySelector('h2') as HTMLElement
    expect(heading.className).toBe('of-d-fs')
    expect(heading.style.getPropertyValue('--of-d-fs')).toBe('var(--of-text-xlarge)')
    // Elsewhere, styles are only kept: the text editor shows words, not design.
    const plain = open(designed).view.dom.querySelector('h2') as HTMLElement
    expect(plain.getAttribute('class')).toBeNull()
    expect(plain.style.getPropertyValue('--of-d-fs')).toBe('')
    expect(plain.getAttribute('data-of-design')).toBe(
      JSON.stringify({ base: { fontSize: 'huge' }, tablet: { fontSize: 'xlarge' } }),
    )
  })

  test('a design that isn’t one is dropped as the editor reads it', () => {
    const html =
      '<p data-of-design="{&quot;base&quot;:{&quot;fontSize&quot;:&quot;url(x)&quot;,&quot;radius&quot;:&quot;full&quot;}}">Hi</p>'
    expect(withoutNulls(open(html).getJSON())).toEqual({
      type: 'doc',
      content: [paragraph('Hi', { design: { base: { radius: 'full' } } })],
    })
    expect(withoutNulls(open('<p data-of-design="not json">Hi</p>').getJSON())).toEqual({
      type: 'doc',
      content: [paragraph('Hi')],
    })
  })
})
