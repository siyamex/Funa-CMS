import { describe, expect, test } from 'bun:test'
import { renderAst } from '@funa-cms/core-sdk/render'
import { type AstNode, astDocSchema, type NavItem } from '@funa-cms/shared'
import { parseClipboard } from '../src/builder/clipboard'
import {
  addElement,
  canContain,
  createElement,
  newAccordionItem,
  newTab,
  starterPart,
  withoutSiteElements,
} from '../src/builder/model'
import { builderSite } from '../src/builder/site-context'

/** The page builder's elements for a header or footer: the site's title, its menus, a copyright line. */

const nav: Record<string, NavItem[]> = {
  primary: [
    {
      id: 'a',
      label: 'About',
      target: { kind: 'post', postId: '01J0000000000000000000000A' },
      openInNewTab: false,
      children: [
        {
          id: 'b',
          label: 'Elsewhere',
          target: { kind: 'url', url: 'https://elsewhere.example' },
          openInNewTab: true,
          children: [],
        },
      ],
    },
  ],
}
const site = builderSite({ site: { title: 'Field Notes', tagline: 'Small things' }, nav })

describe('interactive elements in the builder', () => {
  test('tabs hold tabs, accordions hold items, and those hold content but not more of either', () => {
    expect(canContain('section', 'tabs')).toBe(true)
    expect(canContain('column', 'accordion')).toBe(true)
    expect(canContain('tabs', 'tab')).toBe(true)
    expect(canContain('tabs', 'paragraph')).toBe(false)
    expect(canContain('accordion', 'accordionItem')).toBe(true)
    expect(canContain('accordion', 'tab')).toBe(false)
    expect(canContain('tab', 'paragraph')).toBe(true)
    expect(canContain('accordionItem', 'map')).toBe(true)
    expect(canContain('tab', 'tabs')).toBe(false)
    expect(canContain('accordionItem', 'accordion')).toBe(false)
    expect(canContain('slider', 'image')).toBe(true)
    expect(canContain('slider', 'paragraph')).toBe(false)
    for (const type of ['icon', 'socialLinks', 'map', 'audio', 'slider']) {
      expect(canContain('section', type)).toBe(true)
    }
  })

  test('new ones start with something to change, and draw as the site will', () => {
    const tabs = createElement('tabs')
    expect(tabs.content?.map((tab) => tab.attrs?.['label'])).toEqual(['Tab 1', 'Tab 2'])
    expect(renderAst({ type: 'doc', content: [tabs] })).toContain(
      '<h3 class="of-tabs__label">Tab 1</h3>',
    )
    const accordion = createElement('accordion')
    expect(accordion.content).toHaveLength(2)
    expect(renderAst({ type: 'doc', content: [accordion] })).toContain(
      '<summary class="of-accordion__summary">A question people ask</summary>',
    )
    expect(renderAst({ type: 'doc', content: [createElement('icon')] })).toContain(
      'of-icon--medium',
    )
    // Nothing to show yet: the builder shows what to fill in instead.
    for (const kind of ['slider', 'social', 'map', 'audio'] as const) {
      expect(renderAst({ type: 'doc', content: [createElement(kind)] })).toBe('')
    }
  })

  test('a tab or item pasted on its own comes in tabs or an accordion of its own', () => {
    const page = { type: 'doc' as const, content: [{ type: 'section', content: [] }] }
    const tab = addElement(page, [0], newTab(3))
    expect(tab.doc.content[0]?.content?.[0]?.type).toBe('tabs')
    const item = addElement(page, [0], newAccordionItem())
    expect(item.doc.content[0]?.content?.[0]?.type).toBe('accordion')
    expect(
      parseClipboard(JSON.stringify({ version: 1, nodes: [newTab(1), newAccordionItem()] })),
    ).toHaveLength(2)
  })
})

describe('the site’s elements in the builder', () => {
  test('sit where content does, in sections and columns, but not on the page by themselves', () => {
    for (const type of ['siteTitle', 'siteMenu', 'copyright']) {
      expect(canContain('section', type)).toBe(true)
      expect(canContain('column', type)).toBe(true)
      expect(canContain('doc', type)).toBe(false)
      expect(canContain('buttons', type)).toBe(false)
    }
    // Added to an empty header, one comes in a section of its own.
    const added = addElement({ type: 'doc', content: [] }, null, createElement('menu'))
    expect(added.doc.content[0]?.type).toBe('section')
    expect(added.doc.content[0]?.content?.[0]).toEqual({
      type: 'siteMenu',
      attrs: { menu: 'primary', layout: 'row' },
    })
  })

  test('a new header and footer start with something to change, valid as a document', () => {
    const header = starterPart('header')
    const footer = starterPart('footer')
    expect(astDocSchema.safeParse(header).success).toBe(true)
    expect(astDocSchema.safeParse(footer).success).toBe(true)
    const headerHtml = renderAst(header, { site })
    expect(headerHtml).toContain(
      '<a class="of-site-title__name" href="/" rel="home">Field Notes</a>',
    )
    expect(headerHtml).toContain('class="of-menu of-menu--row of-align-end"')
    const footerHtml = renderAst(footer, { site })
    expect(footerHtml).toContain(`<p class="of-copyright">© ${site.year} Field Notes</p>`)
  })

  test('show the site’s menus, with links to its own pages going nowhere in the builder', () => {
    expect(site.menus['primary']).toEqual([
      {
        label: 'About',
        href: '#',
        openInNewTab: false,
        children: [
          {
            label: 'Elsewhere',
            href: 'https://elsewhere.example',
            openInNewTab: true,
            children: [],
          },
        ],
      },
    ])
  })

  test('can be copied, and are left out of anything pasted into a page', () => {
    const copied: AstNode[] = [
      {
        type: 'section',
        content: [
          createElement('site-title'),
          { type: 'paragraph', content: [{ type: 'text', text: 'Kept' }] },
          { type: 'columns', content: [{ type: 'column', content: [createElement('copyright')] }] },
        ],
      },
    ]
    expect(parseClipboard(JSON.stringify({ version: 1, nodes: copied }))).toEqual(copied)
    expect(parseClipboard(JSON.stringify({ version: 1, nodes: [createElement('menu')] }))).toEqual([
      createElement('menu'),
    ])
    expect(withoutSiteElements(copied)).toEqual([
      {
        type: 'section',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Kept' }] },
          { type: 'columns', content: [{ type: 'column', content: [] }] },
        ],
      },
    ])
    expect(withoutSiteElements([createElement('copyright')])).toEqual([])
  })
})
