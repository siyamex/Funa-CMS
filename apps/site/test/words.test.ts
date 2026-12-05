import { describe, expect, test } from 'bun:test'
import { readingLabel } from '../../../themes/kit/src/helpers'
import { dateFor, wordsFor } from '../../../themes/kit/src/words'

/** The words the kit's pieces say, in English and Dhivehi, and dates as each language writes them. */

const MALE = { locale: 'dv', timezone: 'Indian/Maldives' }

describe('the kit’s words', () => {
  test('a language is matched by its first part, and anything else is English', () => {
    expect(wordsFor('dv').code).toBe('dv')
    expect(wordsFor('dv-MV').code).toBe('dv')
    expect(wordsFor('DV_mv').code).toBe('dv')
    expect(wordsFor('fr').code).toBe('en')
    expect(wordsFor(undefined).code).toBe('en')
    expect(wordsFor('').search).toBe('Search')
  })

  test('Dhivehi has every word English has, all in Thaana', () => {
    const english = wordsFor('en')
    const dhivehi = wordsFor('dv')
    expect(Object.keys(dhivehi).sort()).toEqual(Object.keys(english).sort())
    expect(Object.keys(dhivehi.comments.errors).sort()).toEqual(
      Object.keys(english.comments.errors).sort(),
    )
    const thaana = /[ހ-޿]/
    for (const [key, value] of Object.entries(dhivehi)) {
      if (key === 'code' || typeof value !== 'string') continue
      expect(value, key).toMatch(thaana)
      expect(value, key).not.toMatch(/[A-Za-z]/)
    }
    expect(dhivehi.page(3)).toBe('ޞަފްޙާ 3')
    expect(dhivehi.comments.heading(0)).toBe('ޚިޔާލުތައް')
    expect(dhivehi.comments.heading(4)).toBe('4 ޚިޔާލު')
  })

  test('reading time is said in the language, never less than a minute', () => {
    expect(readingLabel(0)).toBe('1 min read')
    expect(readingLabel(4, 'dv')).toBe('4 މިނިޓުގެ ކިޔުމެއް')
  })
})

describe('dates', () => {
  test('in Dhivehi, with Dhivehi month and day names, in the site’s time zone', () => {
    // 20:00 in UTC is already the next day in Malé.
    expect(dateFor('2026-12-05T20:00:00Z', MALE, 'dv')).toBe('6 ޑިސެންބަރު 2026')
    expect(dateFor('2026-12-05T20:00:00Z', MALE, 'dv', { weekday: true })).toBe(
      'އާދިއްތަ، 6 ޑިސެންބަރު 2026',
    )
    expect(dateFor('2026-01-15T06:00:00Z', MALE, 'dv-MV')).toBe('15 ޖަނަވަރީ 2026')
  })

  test('a time zone that isn’t one falls back to UTC, and a date that isn’t one is empty', () => {
    expect(dateFor('2026-07-04T12:00:00Z', { locale: 'dv', timezone: 'Nowhere/Else' }, 'dv')).toBe(
      '4 ޖުލައި 2026',
    )
    expect(dateFor('not a date', MALE, 'dv')).toBe('')
  })

  test('other languages keep the site’s own format', () => {
    const london = { locale: 'en-GB', timezone: 'Europe/London' }
    expect(dateFor('2026-12-05T10:00:00Z', london)).toBe('5 December 2026')
    expect(dateFor('2026-12-05T10:00:00Z', london, 'en', { weekday: true })).toBe(
      'Saturday, 5 December 2026',
    )
  })
})
