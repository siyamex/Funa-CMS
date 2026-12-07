import { describe, expect, test } from 'bun:test'
import { LENGTH_PATTERN } from '@funa-cms/shared'
import {
  formatLength,
  GRID_SHARES,
  type Length,
  nudged,
  parseLength,
  parseWhole,
  scrubbed,
  snapTo,
  splitLength,
} from '../src/editor-v2/length'

describe('lengths as typed', () => {
  test('a number with a unit, or without one, which takes the field’s own', () => {
    expect(parseLength('24px')).toEqual({ value: 24, unit: 'px' })
    expect(parseLength('1.5 rem')).toEqual({ value: 1.5, unit: 'rem' })
    expect(parseLength(' 50% ')).toEqual({ value: 50, unit: '%' })
    expect(parseLength('2,5em')).toEqual({ value: 2.5, unit: 'em' })
    expect(parseLength('10VH')).toEqual({ value: 10, unit: 'vh' })
    expect(parseLength('16')).toEqual({ value: 16, unit: 'px' })
    expect(parseLength('16', '%')).toEqual({ value: 16, unit: '%' })
  })

  test('words, other units and odd shapes aren’t lengths', () => {
    for (const bad of [
      '',
      'big',
      '12pt',
      'calc(1px)',
      '1px 2px',
      '1e3px',
      '--',
      'px',
      '12 12',
      '24px;',
    ]) {
      expect(parseLength(bad)).toBeNull()
    }
  })

  test('what is kept has one decimal, a unit and bounds, and passes the page’s own check', () => {
    expect(formatLength({ value: 24, unit: 'px' })).toBe('24px')
    expect(formatLength({ value: 1.25, unit: 'rem' })).toBe('1.3rem')
    expect(formatLength({ value: 0, unit: 'rem' })).toBe('0')
    expect(formatLength({ value: -5, unit: 'px' })).toBe('0')
    expect(formatLength({ value: 123456, unit: 'px' })).toBe('9999.9px')
    expect(formatLength({ value: Number.NaN, unit: 'px' })).toBeNull()
    for (const value of [0.1, 7, 99.9, 1234.5, 9999.9]) {
      for (const unit of ['px', 'rem', 'em', '%', 'vw', 'vh'] as const) {
        const text = formatLength({ value, unit }) as string
        expect(LENGTH_PATTERN.test(text)).toBe(true)
      }
    }
  })

  test('taking a stored length apart, and nothing for nothing', () => {
    expect(splitLength('24px')).toEqual({ value: 24, unit: 'px' })
    expect(splitLength('0')).toEqual({ value: 0, unit: 'px' })
    expect(splitLength(undefined)).toBeNull()
    expect(splitLength('large')).toBeNull()
  })
})

describe('nudging and dragging', () => {
  test('arrow keys move by a step, ten with Shift, a tenth with Alt, and never below nothing', () => {
    const ten = { value: 10, unit: 'px' as const }
    expect(nudged(ten, 1).value).toBe(11)
    expect(nudged(ten, -1, { shift: true }).value).toBe(0)
    expect(nudged(ten, 1, { shift: true }).value).toBe(20)
    expect(nudged(ten, 1, { alt: true }).value).toBe(10.1)
    expect(nudged({ value: 0, unit: 'px' }, -1).value).toBe(0)
    expect(nudged({ value: 1, unit: 'rem' }, 1).value).toBe(1.1)
    expect(nudged({ value: 9999.5, unit: 'px' }, 1, { shift: true }).value).toBe(9999.9)
  })

  test('repeated nudges don’t drift', () => {
    let length: Length = { value: 0, unit: 'rem' }
    for (let n = 0; n < 3; n += 1) length = nudged(length, 1)
    expect(length.value).toBe(0.3)
  })

  test('dragging a label: a notch every two pixels, ten times as far with Shift', () => {
    const start = { value: 20, unit: 'px' as const }
    expect(scrubbed(start, 10).value).toBe(25)
    expect(scrubbed(start, -10).value).toBe(15)
    expect(scrubbed(start, 10, { shift: true }).value).toBe(70)
    expect(scrubbed(start, -500).value).toBe(0)
    expect(scrubbed(start, 1).value).toBe(21)
    expect(scrubbed(start, 0)).toEqual(start)
  })
})

describe('whole numbers and the grid', () => {
  test('opacity and angles are whole numbers within limits', () => {
    expect(parseWhole('50', 0, 100)).toBe(50)
    expect(parseWhole('150', 0, 100)).toBe(100)
    expect(parseWhole('-5', 0, 100)).toBe(0)
    expect(parseWhole('5.5', 0, 100)).toBeNull()
    expect(parseWhole('abc', 0, 100)).toBeNull()
  })

  test('column shares snap to a 12-column grid, as whole percentages the page accepts', () => {
    expect(GRID_SHARES).toEqual([8, 17, 25, 33, 42, 50, 58, 67, 75, 83, 92])
    expect(snapTo(48, GRID_SHARES)).toBe(50)
    expect(snapTo(30, GRID_SHARES)).toBe(33)
    expect(snapTo(1, GRID_SHARES)).toBe(8)
    expect(snapTo(99, GRID_SHARES)).toBe(92)
  })
})
