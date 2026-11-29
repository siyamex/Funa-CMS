import { describe, expect, test } from 'bun:test'
import {
  type AstDoc,
  applyJsonPatch,
  createJsonPatch,
  JsonPatchError,
  jsonEqual,
  jsonPatchSchema,
} from '../src'

const doc = (...content: AstDoc['content']): AstDoc => ({ type: 'doc', content })
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

describe('createJsonPatch', () => {
  test('identical documents produce an empty patch', () => {
    expect(createJsonPatch(doc(para('a')), doc(para('a')))).toEqual([])
  })

  test('a one-word edit stays small', () => {
    const patch = createJsonPatch(doc(para('a'), para('b')), doc(para('a'), para('c')))
    expect(patch).toEqual([{ op: 'replace', path: '/content/1/content/0/text', value: 'c' }])
  })

  test('escapes / and ~ in keys, per RFC 6901', () => {
    const before = { 'a/b': 1, 'c~d': 1 }
    const after = { 'a/b': 2, 'c~d': 2 }
    const patch = createJsonPatch(before, after)
    expect(patch.map((operation) => operation.path)).toEqual(['/a~1b', '/c~0d'])
    expect(applyJsonPatch(before, patch)).toEqual(after)
  })

  test('its output always satisfies the stored schema', () => {
    const patch = createJsonPatch(doc(para('a')), doc(para('b'), para('c')))
    expect(jsonPatchSchema.safeParse(patch).success).toBe(true)
  })

  test.each([
    ['arrays that grow', [1], [1, 2, 3]],
    ['arrays that shrink', [1, 2, 3], [1]],
    ['arrays emptied', [1, 2], []],
    ['type changes', { a: [1] }, { a: { b: 1 } }],
    ['a value to null', { a: 1 }, { a: null }],
    ['null to a value', { a: null }, { a: 1 }],
    ['falsy values', { a: 1, b: 1, c: 1 }, { a: 0, b: '', c: false }],
    ['removed keys', { a: 1, b: 2 }, { a: 1 }],
    ['added keys', { a: 1 }, { a: 1, b: { c: [] } }],
    ['the root itself', [1], { a: 1 }],
    ['primitives at the root', 1, 2],
    ['an empty string key', { '': 1 }, { '': 2 }],
  ])('round trips %s', (_label, before, after) => {
    expect(applyJsonPatch(before, createJsonPatch(before, after))).toEqual(after as never)
  })

  test('keys set to undefined count as absent, as they do in JSON', () => {
    expect(createJsonPatch({ a: undefined, b: 1 }, { b: 1 })).toEqual([])
    expect(jsonEqual({ a: undefined }, {})).toBe(true)
  })
})

describe('random documents round trip', () => {
  // A seeded generator, so a failure here can be reproduced exactly.
  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }

  const value = (next: () => number, depth: number): unknown => {
    const roll = next()
    if (depth <= 0 || roll < 0.3) {
      return [null, true, false, 0, 1, 'text', '', '/~', 'مرحبا'][Math.floor(next() * 9)]
    }
    const size = Math.floor(next() * 4)
    if (roll < 0.65) return Array.from({ length: size }, () => value(next, depth - 1))
    const keys = ['a', 'b', 'c/d', 'e~f', 'content', 'attrs']
    return Object.fromEntries(
      Array.from({ length: size }, () => [
        keys[Math.floor(next() * keys.length)] as string,
        value(next, depth - 1),
      ]),
    )
  }

  test('for 2000 pairs', () => {
    for (let seed = 1; seed <= 2000; seed += 1) {
      const next = random(seed)
      const before = value(next, 5)
      const after = value(next, 5)
      const snapshot = structuredClone(before)
      const result = applyJsonPatch(before, createJsonPatch(before, after))
      expect(result).toEqual(after as never)
      expect(before).toEqual(snapshot as never)
    }
  })
})

describe('applyJsonPatch', () => {
  test('supports move, copy and test', () => {
    const input = { a: { b: 1 }, list: [1, 2] }
    expect(applyJsonPatch(input, [{ op: 'move', from: '/a/b', path: '/c' }])).toEqual({
      a: {},
      list: [1, 2],
      c: 1,
    } as never)
    expect(applyJsonPatch(input, [{ op: 'copy', from: '/list/0', path: '/list/-' }])).toEqual({
      a: { b: 1 },
      list: [1, 2, 1],
    })
    expect(() => applyJsonPatch(input, [{ op: 'test', path: '/list/0', value: 9 }])).toThrow(
      JsonPatchError,
    )
    expect(applyJsonPatch(input, [{ op: 'test', path: '/list/0', value: 1 }])).toEqual(input)
  })

  test('add inserts into arrays rather than overwriting', () => {
    expect(applyJsonPatch([1, 3], [{ op: 'add', path: '/1', value: 2 }])).toEqual([1, 2, 3])
  })

  test('a value added by a patch is a copy', () => {
    const shared = { n: 1 }
    const patch = [
      { op: 'add' as const, path: '/a', value: shared },
      { op: 'add' as const, path: '/b', value: shared },
      { op: 'replace' as const, path: '/a/n', value: 2 },
    ]
    expect(applyJsonPatch({}, patch)).toEqual({ a: { n: 2 }, b: { n: 1 } } as never)
    expect(shared.n).toBe(1)
  })

  test.each([
    ['a missing path', [{ op: 'replace', path: '/missing', value: 1 }]],
    ['removing a missing key', [{ op: 'remove', path: '/missing' }]],
    ['an index past the end', [{ op: 'replace', path: '/list/9', value: 1 }]],
    ['removing past the end', [{ op: 'remove', path: '/list/2' }]],
    ['a non-numeric index', [{ op: 'replace', path: '/list/x', value: 1 }]],
    ['a leading-zero index', [{ op: 'replace', path: '/list/01', value: 1 }]],
    ['walking through a primitive', [{ op: 'add', path: '/n/x', value: 1 }]],
    ['moving a value into itself', [{ op: 'move', from: '/obj', path: '/obj/inner' }]],
  ])('refuses %s', (_label, patch) => {
    const input = { list: [1, 2], n: 1, obj: {} }
    expect(() => applyJsonPatch(input, patch as never)).toThrow(JsonPatchError)
  })

  test.each(['/__proto__/polluted', '/a/__proto__/polluted', '/constructor/prototype/polluted'])(
    'cannot pollute a prototype through %s',
    (path) => {
      expect(() => applyJsonPatch({ a: {} }, [{ op: 'add', path, value: true }])).toThrow(
        JsonPatchError,
      )
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    },
  )

  test('inherited properties do not count as existing', () => {
    expect(() => applyJsonPatch({}, [{ op: 'replace', path: '/toString', value: 1 }])).toThrow(
      JsonPatchError,
    )
  })
})
