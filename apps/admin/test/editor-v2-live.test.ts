import { describe, expect, test } from 'bun:test'
import { ApiRequestError } from '../src/api'
import { holderOf } from '../src/editor-v2/live'

describe('the lock’s refusal', () => {
  test('names who has the page', () => {
    const error = new ApiRequestError(423, 'locked', 'Ada is editing this page right now.', {
      by: { id: 'u1', name: 'Ada' },
    })
    expect(holderOf(error)).toEqual({ id: 'u1', name: 'Ada' })
  })

  test('a refusal without a name still says someone has it; other errors are not a lock', () => {
    expect(holderOf(new ApiRequestError(423, 'locked', 'x'))?.name).toBe('Someone')
    expect(holderOf(new ApiRequestError(500, 'server_error', 'x'))).toBeNull()
    expect(holderOf(new ApiRequestError(0, 'network', 'offline'))).toBeNull()
    expect(holderOf(new Error('nope'))).toBeNull()
  })
})
