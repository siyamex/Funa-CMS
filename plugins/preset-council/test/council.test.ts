import { describe, expect, test } from 'bun:test'
import { detailsHtml } from '@funa-cms/preset-kit/server'
import { languages } from '@funa-cms/preset-kit/shape'
import { council } from '../src/shape'

describe('the council preset', () => {
  test('names a page or a type of its own for every menu item', () => {
    for (const entry of council.menu) {
      if ('page' in entry) expect(council.pages.map((page) => page.slug)).toContain(entry.page)
      else if ('type' in entry) expect(council.types.map((type) => type.slug)).toContain(entry.type)
    }
  })

  test('shows nothing under a post that has no facts or documents', () => {
    for (const type of council.types) {
      for (const language of languages) expect(detailsHtml(type, {}, language)).toBe('')
    }
  })

  test('leaves out a stored document whose address could run code', () => {
    const [notice] = council.types
    const meta = { attachments: [{ url: 'javascript:alert(1)', name: 'x' }] }
    expect(notice && detailsHtml(notice, meta, 'en')).toBe('')
  })
})
