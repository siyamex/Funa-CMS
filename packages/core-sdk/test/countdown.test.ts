import { describe, expect, test } from 'bun:test'
import { type AstDoc, countdownOf, momentFromField, momentToField } from '@funa-cms/shared'
import { remainingOf } from '../src/blocks-client'
import { renderAst } from '../src/render'

const doc = (attrs: Record<string, unknown>): AstDoc => ({
  type: 'doc',
  content: [{ type: 'countdown', attrs }],
})
const until = '2030-12-31T18:00:00.000Z'

describe('a countdown', () => {
  test('writes the moment itself, so a page kept for a while is still right', () => {
    const html = renderAst(doc({ until, label: 'Sale ends in', done: 'Over' }))
    expect(html).toContain(`data-of-countdown="${until}"`)
    expect(html).toContain('31 December 2030')
    expect(html).toContain('UTC')
    expect(html).toContain('Sale ends in')
    expect(html).toContain('<p class="of-countdown__done" hidden>Over</p>')
  })

  test('draws nothing without a real date, and empty boxes in the builder', () => {
    for (const bad of [undefined, 'tomorrow', '2030-13-45T99:00:00Z', '2030-01-01', 5]) {
      expect(renderAst(doc({ until: bad }))).toBe('')
    }
    const inBuilder = renderAst(doc({}), { device: 'desktop' })
    expect(inBuilder.match(/of-countdown__unit"/g)).toHaveLength(4)
    expect(inBuilder).not.toContain('data-of-countdown')
  })

  test('counts what is left, and never below nothing', () => {
    expect(remainingOf(90_061_000)).toEqual([1, 1, 1, 1])
    expect(remainingOf(-5000)).toEqual([0, 0, 0, 0])
  })

  test('a date picked in the builder comes back as it was picked', () => {
    const stored = momentFromField('2030-06-15T09:30')
    expect(countdownOf({ until: stored }).until).toBe(stored as string)
    expect(momentToField(stored as string)).toBe('2030-06-15T09:30')
    expect(momentFromField('')).toBeUndefined()
    expect(momentToField(null)).toBe('')
  })
})
