import { describe, expect, test } from 'bun:test'
import type { AstDoc } from '@funa-cms/shared'
import {
  clearBackup,
  MAX_BACKUP_CHARS,
  offerable,
  readBackup,
  saveBackup,
} from '../src/editor-v2/backup'

const memory = () => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}
const doc = (word: string): AstDoc => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: word }] }],
})

describe('the local backup', () => {
  test('a kept copy comes back as it was, per page', () => {
    const store = memory()
    expect(saveBackup(store, 'a', 3, doc('hello'), 1000)).toBe(true)
    expect(readBackup(store, 'a')).toEqual({ at: 1000, version: 3, doc: doc('hello') })
    expect(readBackup(store, 'b')).toBeNull()
    expect(readBackup(store, null)).toBeNull()
    clearBackup(store, 'a')
    expect(readBackup(store, 'a')).toBeNull()
  })

  test('storage that is missing, full or holding rubbish is a quiet no', () => {
    expect(saveBackup(null, 'a', 1, doc('x'))).toBe(false)
    expect(readBackup(null, 'a')).toBeNull()
    const full = {
      ...memory(),
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(saveBackup(full, 'a', 1, doc('x'))).toBe(false)
    const rubbish = memory()
    rubbish.setItem('funa.editor.backup.a', '{not json')
    expect(readBackup(rubbish, 'a')).toBeNull()
    rubbish.setItem(
      'funa.editor.backup.a',
      JSON.stringify({ at: 1, version: 1, doc: { type: 'x' } }),
    )
    expect(readBackup(rubbish, 'a')).toBeNull()
  })

  test('a page too big to keep is not kept, and nothing half-written is left', () => {
    const store = memory()
    const big = doc('x'.repeat(MAX_BACKUP_CHARS))
    expect(saveBackup(store, 'a', 1, big)).toBe(false)
    expect(store.data.size).toBe(0)
  })

  test('only a copy that differs, and is not from an older version, is offered', () => {
    const copy = { at: 1, version: 4, doc: doc('mine') }
    expect(offerable(copy, doc('theirs'), 4)).toBe(copy)
    expect(offerable(copy, doc('theirs'), 3)).toBe(copy)
    expect(offerable(copy, doc('mine'), 4)).toBeNull()
    expect(offerable(copy, doc('theirs'), 5)).toBeNull()
    expect(offerable(null, doc('theirs'), 1)).toBeNull()
  })
})
