import { describe, expect, test } from 'bun:test'
import {
  isIconName,
  isSocialUrl,
  MAX_SOCIAL_LINKS,
  mapEmbedUrl,
  mapLinkUrl,
  mapPlaceOf,
  parseMapPlace,
  socialLinksOf,
} from '../src'

describe('map places', () => {
  test('come from coordinates or a link to a map, with its zoom where it has one', () => {
    expect(parseMapPlace('51.5072, -0.1276')).toEqual({ lat: 51.5072, lon: -0.1276, zoom: 15 })
    expect(parseMapPlace('  -33.8688 151.2093 ')).toEqual({
      lat: -33.8688,
      lon: 151.2093,
      zoom: 15,
    })
    expect(parseMapPlace('https://www.openstreetmap.org/#map=17/48.85837/2.29448')).toEqual({
      lat: 48.85837,
      lon: 2.29448,
      zoom: 17,
    })
    expect(
      parseMapPlace('https://www.openstreetmap.org/?mlat=48.8584&mlon=2.2945#map=12/48.86/2.29'),
    ).toEqual({ lat: 48.86, lon: 2.29, zoom: 12 })
    expect(
      parseMapPlace(
        'https://www.google.com/maps/place/Eiffel+Tower/@48.8583701,2.2944813,16z/data=x',
      ),
    ).toEqual({ lat: 48.8583701, lon: 2.2944813, zoom: 16 })
    expect(parseMapPlace('https://maps.google.com/?q=40.6892,-74.0445')).toEqual({
      lat: 40.6892,
      lon: -74.0445,
      zoom: 15,
    })
  })

  test('aren’t made up from anything else, or from places off the map', () => {
    for (const text of ['', 'London', '91, 0', '0, 181', 'https://example.com/', '1.2.3, 4']) {
      expect(parseMapPlace(text)).toBeNull()
    }
    // Beyond the map's projection.
    expect(parseMapPlace('89, 10')).toBeNull()
  })

  test('settings that aren’t numbers in range are no place; a bad zoom falls back', () => {
    expect(mapPlaceOf({ lat: '51', lon: 0 })).toBeNull()
    expect(mapPlaceOf({ lat: Number.NaN, lon: 0 })).toBeNull()
    expect(mapPlaceOf({ lat: 51, lon: 0, zoom: 40 })).toEqual({ lat: 51, lon: 0, zoom: 15 })
    expect(mapPlaceOf({ lat: 51, lon: 0, zoom: 2.5 })).toEqual({ lat: 51, lon: 0, zoom: 15 })
  })

  test('make OpenStreetMap addresses with the place marked, wider when zoomed out', () => {
    const near = new URL(mapEmbedUrl({ lat: 51.5072, lon: -0.1276, zoom: 16 }))
    expect(near.origin).toBe('https://www.openstreetmap.org')
    expect(near.searchParams.get('marker')).toBe('51.5072,-0.1276')
    expect(near.searchParams.get('layer')).toBe('mapnik')
    const box = (url: URL) => (url.searchParams.get('bbox') ?? '').split(',').map(Number)
    const [west, south, east, north] = box(near) as [number, number, number, number]
    expect(west).toBeLessThan(-0.1276)
    expect(east).toBeGreaterThan(-0.1276)
    expect(south).toBeLessThan(51.5072)
    expect(north).toBeGreaterThan(51.5072)
    const far = box(new URL(mapEmbedUrl({ lat: 51.5072, lon: -0.1276, zoom: 10 })))
    expect((far[2] as number) - (far[0] as number)).toBeGreaterThan(east - west)
    expect(mapLinkUrl({ lat: 51.5072, lon: -0.1276, zoom: 16 })).toBe(
      'https://www.openstreetmap.org/?mlat=51.5072&mlon=-0.1276#map=16/51.5072/-0.1276',
    )
  })
})

describe('social links', () => {
  test('are web addresses, mailto: for email, and the site’s own path for a feed', () => {
    expect(isSocialUrl('instagram', 'https://instagram.com/someone')).toBe(true)
    expect(isSocialUrl('instagram', 'http://instagram.com/someone')).toBe(true)
    expect(isSocialUrl('instagram', 'javascript:alert(1)')).toBe(false)
    expect(isSocialUrl('instagram', 'instagram.com/someone')).toBe(false)
    expect(isSocialUrl('instagram', '/feed')).toBe(false)
    expect(isSocialUrl('instagram', 'https://instagram.com/a b')).toBe(false)
    expect(isSocialUrl('email', 'mailto:hello@example.com')).toBe(true)
    expect(isSocialUrl('email', 'https://example.com')).toBe(false)
    expect(isSocialUrl('email', 'mailto:not-an-address')).toBe(false)
    expect(isSocialUrl('rss', '/feed')).toBe(true)
    expect(isSocialUrl('rss', '//evil.example/feed')).toBe(false)
  })

  test('only usable ones are kept, in order, up to the limit', () => {
    const many = Array.from({ length: MAX_SOCIAL_LINKS + 5 }, (_, n) => ({
      network: 'website',
      url: `https://example.com/${n}`,
    }))
    expect(socialLinksOf(many)).toHaveLength(MAX_SOCIAL_LINKS)
    expect(
      socialLinksOf([
        { network: 'myspace', url: 'https://myspace.com/x' },
        { network: 'x', url: 'javascript:alert(1)' },
        null,
        'https://x.com',
        { network: 'x', url: ' https://x.com/someone ' },
      ]),
    ).toEqual([{ network: 'x', url: 'https://x.com/someone' }])
    expect(socialLinksOf('nope')).toEqual([])
  })

  test('icons are known by name', () => {
    expect(isIconName('star')).toBe(true)
    expect(isIconName('constructor')).toBe(false)
    expect(isIconName(1)).toBe(false)
  })
})
