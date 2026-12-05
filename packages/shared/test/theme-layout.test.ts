import { describe, expect, test } from 'bun:test'
import {
  defaultThemeLayout,
  homeSectionsFor,
  MAX_HOME_SECTIONS,
  sectionOf,
  themeLayoutOf,
  themeLayoutSchema,
} from '../src/theme-layout'

const theme = {
  supports: ['intro', 'featured', 'latest', 'topics', 'cta', 'text'] as const,
  defaults: [sectionOf('intro'), sectionOf('featured'), sectionOf('latest'), sectionOf('topics')],
}

describe('the home page’s sections', () => {
  test('are the theme’s own until the site arranges them', () => {
    expect(homeSectionsFor(defaultThemeLayout, theme).map((section) => section.type)).toEqual([
      'intro',
      'featured',
      'latest',
      'topics',
    ])
  })

  test('follow the site’s order, leaving out hidden ones and kinds the theme doesn’t draw', () => {
    const layout = themeLayoutSchema.parse({
      home: [
        { id: 'topics', type: 'topics' },
        { id: 'welcome', type: 'intro', hidden: true },
        { id: 'latest', type: 'latest' },
        { id: 'note', type: 'text', settings: { heading: 'Hello', text: 'One.\n\nTwo.' } },
      ],
    })
    const drawn = homeSectionsFor(layout, { ...theme, supports: ['latest', 'topics', 'intro'] })
    expect(drawn.map((section) => section.id)).toEqual(['topics', 'latest'])
  })

  test('always include the latest posts, which carry the paging', () => {
    const layout = themeLayoutSchema.parse({ home: [{ id: 'hello', type: 'intro' }] })
    expect(homeSectionsFor(layout, theme).map((section) => section.type)).toEqual([
      'intro',
      'latest',
    ])
  })

  test('fill in settings, and refuse what can’t be drawn safely', () => {
    expect(sectionOf('featured').settings).toEqual({ title: '', count: 3 })
    for (const bad of [
      { home: [{ id: 'x', type: 'cta', settings: { buttonUrl: 'javascript:alert(1)' } }] },
      { home: [{ id: 'x', type: 'text', settings: { text: 'a'.repeat(501) } }] },
      { home: [{ id: 'x', type: 'banner' }] },
      // Some kinds only once, and every id its own.
      {
        home: [
          { id: 'a', type: 'latest' },
          { id: 'b', type: 'latest' },
        ],
      },
      {
        home: [
          { id: 'a', type: 'text' },
          { id: 'a', type: 'cta' },
        ],
      },
      {
        home: Array.from({ length: MAX_HOME_SECTIONS + 1 }, (_, i) => ({
          id: `t${i}`,
          type: 'text',
        })),
      },
    ]) {
      expect(themeLayoutSchema.safeParse(bad).success).toBe(false)
    }
    // Buttons may go to a path, an anchor, the web or an email address.
    for (const buttonUrl of ['/contact', '#latest', 'https://example.com', 'mailto:a@b.example']) {
      expect(
        themeLayoutSchema.safeParse({ home: [{ id: 'x', type: 'cta', settings: { buttonUrl } }] })
          .success,
      ).toBe(true)
    }
  })
})

describe('a stored layout', () => {
  test('keeps what it can when part of it is damaged', () => {
    const layout = themeLayoutOf({
      layout: {
        home: [
          { id: 'ok', type: 'topics' },
          { id: 'bad', type: 'banner' },
          { id: 'latest', type: 'latest' },
        ],
        header: { sticky: false, search: 'yes' },
        post: { share: false },
      },
    })
    expect(layout.home?.map((section) => section.id)).toEqual(['ok', 'latest'])
    expect(layout.header).toEqual({ sticky: false, search: true, tagline: true, button: true })
    expect(layout.post.share).toBe(false)
    expect(layout.post.related).toBe(true)
  })

  test('is the theme’s own when there’s none, or it isn’t one', () => {
    expect(themeLayoutOf({})).toEqual(defaultThemeLayout)
    expect(themeLayoutOf({ layout: 'nonsense' })).toEqual(defaultThemeLayout)
    expect(defaultThemeLayout.home).toBeUndefined()
    expect(defaultThemeLayout.footer.recent).toBe(true)
  })
})
