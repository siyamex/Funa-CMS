import { describe, expect, test } from 'bun:test'
import { LENGTH_PATTERN } from '@funa-cms/shared'
import {
  columnShare,
  paddingAfterDrag,
  SPACER_HEIGHTS,
  spacerSizeFor,
  widthAfterDrag,
} from '../src/editor-v2/resize-math'

describe('dragging a column’s edge', () => {
  test('the share follows the pointer and snaps to the 12-column grid', () => {
    // A 400px column in an 800px row is 50%.
    expect(columnShare(400, 800, 0, false)).toBe(50)
    // 510px of 800 is 63.75%, nearest the grid's 67.
    expect(columnShare(400, 800, 110, false)).toBe(67)
    // 250px of 800 is 31.25%, nearest 33.
    expect(columnShare(400, 800, -150, false)).toBe(33)
    // 795px is 99%, past what a column may be (90); and 5px is under it (10).
    expect(columnShare(400, 800, 395, false)).toBe(90)
    expect(columnShare(400, 800, -395, false)).toBe(10)
  })

  test('never smaller or larger than a column may be', () => {
    for (const distance of [-5000, -400, 0, 400, 5000]) {
      const share = columnShare(300, 900, distance, false)
      expect(share).toBeGreaterThanOrEqual(10)
      expect(share).toBeLessThanOrEqual(90)
      expect(Number.isInteger(share)).toBe(true)
    }
    expect(columnShare(100, 0, 50, false)).toBe(10)
  })

  test('in a right-to-left row the far edge is the left one, so the pointer moving left grows it', () => {
    expect(columnShare(400, 800, -100, true)).toBe(columnShare(400, 800, 100, false))
    expect(columnShare(400, 800, 100, true)).toBe(columnShare(400, 800, -100, false))
  })
})

describe('dragging a section’s edges and a picture’s corner', () => {
  test('toward the middle makes padding deeper, from either edge, and never below nothing', () => {
    expect(paddingAfterDrag(40, 24, 'top')).toBe('64px')
    expect(paddingAfterDrag(40, -24, 'top')).toBe('16px')
    expect(paddingAfterDrag(40, -24, 'bottom')).toBe('64px')
    expect(paddingAfterDrag(40, 24, 'bottom')).toBe('16px')
    expect(paddingAfterDrag(10, 500, 'bottom')).toBe('0')
    expect(paddingAfterDrag(40.4, 0, 'top')).toBe('40px')
  })

  test('a picture’s width follows its corner, with a floor, in the page’s own form', () => {
    expect(widthAfterDrag(300, 80, false)).toBe('380px')
    expect(widthAfterDrag(300, 80, true)).toBe('220px')
    expect(widthAfterDrag(300, -1000, false)).toBe('16px')
    for (const start of [0, 17, 640, 9000]) {
      for (const distance of [-50, 0, 50, 5000]) {
        expect(LENGTH_PATTERN.test(widthAfterDrag(start, distance, false))).toBe(true)
        expect(LENGTH_PATTERN.test(paddingAfterDrag(start, distance, 'top'))).toBe(true)
      }
    }
  })

  test('a spacer takes the named height nearest to where it was dragged', () => {
    expect(spacerSizeFor(0)).toBe('small')
    expect(spacerSizeFor(30)).toBe('medium')
    expect(spacerSizeFor(60)).toBe('medium')
    expect(spacerSizeFor(61)).toBe('large')
    expect(spacerSizeFor(110)).toBe('xlarge')
    expect(spacerSizeFor(9999)).toBe('xlarge')
    for (const [name, px] of Object.entries(SPACER_HEIGHTS)) expect(spacerSizeFor(px)).toBe(name)
  })
})
