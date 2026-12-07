import { describe, expect, test } from 'bun:test'
import { news } from '../src/shape'

describe('the news preset', () => {
  test('links the menu and the breaking mark to terms it creates', () => {
    const has = (taxonomy: string, term: string) =>
      news.taxonomies
        .find((each) => each.slug === taxonomy)
        ?.terms.some((each) => each.slug === term)
    for (const entry of news.menu) {
      if ('term' in entry) expect(has(entry.taxonomy, entry.term)).toBe(true)
      else if ('page' in entry) expect(news.pages.map((page) => page.slug)).toContain(entry.page)
    }
    expect(news.alerts && has(news.alerts.taxonomy, news.alerts.term)).toBe(true)
  })

  test('keeps articles as ordinary posts', () => {
    expect(news.types).toHaveLength(0)
    for (const taxonomy of news.taxonomies) expect(taxonomy.postTypes).toEqual(['post'])
  })
})
