import { describe, expect, test } from 'bun:test'
import { detailsHtml } from '@funa-cms/preset-kit/server'
import type { PresetType } from '@funa-cms/preset-kit/shape'
import { school } from '../src/shape'

const type = (slug: string) => school.types.find((each) => each.slug === slug) as PresetType

describe('the school preset', () => {
  test('names a page or a type of its own for every menu item', () => {
    for (const entry of school.menu) {
      if ('page' in entry) expect(school.pages.map((page) => page.slug)).toContain(entry.page)
      else if ('type' in entry) expect(school.types.map((each) => each.slug)).toContain(entry.type)
    }
  })

  test('orders and dates lists only by fields the type has', () => {
    for (const each of school.types) {
      const keys = each.fields.map((field) => field.key)
      if (each.listDate) expect(keys).toContain(each.listDate)
      if (each.order?.by === 'upcoming') expect(keys).toContain(each.order.key)
    }
  })

  test('draws photos as a gallery with a lightbox, escaped', () => {
    const drawn = detailsHtml(
      type('album'),
      { photos: [{ url: '/media/a.jpg', alt: 'Sports "day"', thumb: '/media/a-320.webp' }] },
      'en',
    )
    expect(drawn).toContain('data-of-lightbox')
    expect(drawn).toContain('src="/media/a-320.webp"')
    expect(drawn).toContain('href="/media/a.jpg"')
    expect(drawn).toContain('Sports &quot;day&quot;')
  })

  test('links a staff member’s email and phone', () => {
    const drawn = detailsHtml(type('staff'), { email: 'a@b.mv', phone: '+960 777-1234' }, 'dv')
    expect(drawn).toContain('href="mailto:a@b.mv"')
    expect(drawn).toContain('href="tel:+9607771234"')
  })
})
