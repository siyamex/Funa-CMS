import type { JsonPatch, JsonPatchOperation } from './revisions'

/** The patch can't be applied to this document. For revisions, that means history is damaged. */
export class JsonPatchError extends Error {
  override name = 'JsonPatchError'
}

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Keys holding `undefined` don't exist in JSON, so they count as absent. */
const definedKeys = (value: JsonObject) =>
  Object.keys(value).filter((key) => value[key] !== undefined)

export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]))
  }
  if (!isObject(a) || !isObject(b)) return false
  const keys = definedKeys(a)
  return (
    keys.length === definedKeys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]))
  )
}

const escapeSegment = (segment: string) => segment.replaceAll('~', '~0').replaceAll('/', '~1')
const unescapeSegment = (segment: string) => segment.replaceAll('~1', '/').replaceAll('~0', '~')

function collectChanges(from: unknown, to: unknown, path: string, patch: JsonPatch): void {
  if (jsonEqual(from, to)) return

  if (Array.isArray(from) && Array.isArray(to)) {
    const shared = Math.min(from.length, to.length)
    for (let i = 0; i < shared; i += 1) collectChanges(from[i], to[i], `${path}/${i}`, patch)
    for (let i = shared; i < to.length; i += 1) {
      patch.push({ op: 'add', path: `${path}/${i}`, value: to[i] })
    }
    // From the end, so earlier removals don't shift the indexes of later ones.
    for (let i = from.length - 1; i >= shared; i -= 1) {
      patch.push({ op: 'remove', path: `${path}/${i}` })
    }
    return
  }

  if (isObject(from) && isObject(to)) {
    for (const key of definedKeys(from)) {
      const child = `${path}/${escapeSegment(key)}`
      if (to[key] === undefined) patch.push({ op: 'remove', path: child })
      else collectChanges(from[key], to[key], child, patch)
    }
    for (const key of definedKeys(to)) {
      if (from[key] === undefined) {
        patch.push({ op: 'add', path: `${path}/${escapeSegment(key)}`, value: to[key] })
      }
    }
    return
  }

  patch.push({ op: 'replace', path, value: to })
}

/** An RFC 6902 patch that turns `from` into `to`. */
export function createJsonPatch(from: unknown, to: unknown): JsonPatch {
  const patch: JsonPatch = []
  collectChanges(from, to, '', patch)
  return patch
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])

function parsePointer(pointer: string): string[] {
  if (pointer === '') return []
  if (!pointer.startsWith('/')) throw new JsonPatchError(`Invalid JSON pointer "${pointer}"`)
  const segments = pointer.slice(1).split('/').map(unescapeSegment)
  // Refused outright, so a stored patch can never reach an object's prototype.
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      throw new JsonPatchError(`Forbidden JSON pointer segment "${segment}"`)
    }
  }
  return segments
}

function arrayIndex(segment: string, length: number, allowEnd: boolean): number {
  if (allowEnd && segment === '-') return length
  if (!/^(?:0|[1-9]\d*)$/.test(segment)) throw new JsonPatchError(`Invalid index "${segment}"`)
  const index = Number(segment)
  if (index > length || (index === length && !allowEnd)) {
    throw new JsonPatchError(`Index ${index} is out of bounds`)
  }
  return index
}

function childOf(parent: unknown, segment: string): unknown {
  if (Array.isArray(parent)) return parent[arrayIndex(segment, parent.length, false)]
  if (isObject(parent) && Object.hasOwn(parent, segment)) return parent[segment]
  throw new JsonPatchError(`Path segment "${segment}" does not exist`)
}

function read(root: unknown, segments: readonly string[]): unknown {
  let current = root
  for (const segment of segments) current = childOf(current, segment)
  return current
}

interface Located {
  parent: unknown
  key: string
}

function locate(root: unknown, segments: readonly string[]): Located {
  const key = segments.at(-1)
  if (key === undefined) throw new JsonPatchError('The document root has no parent')
  return { parent: read(root, segments.slice(0, -1)), key }
}

function addAt(root: unknown, segments: readonly string[], value: unknown): unknown {
  if (segments.length === 0) return value
  const { parent, key } = locate(root, segments)
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, true), 0, value)
  else if (isObject(parent)) parent[key] = value
  else throw new JsonPatchError(`Cannot add to a non-container at "${key}"`)
  return root
}

function removeAt(root: unknown, segments: readonly string[]): unknown {
  if (segments.length === 0) return null
  const { parent, key } = locate(root, segments)
  if (Array.isArray(parent)) {
    parent.splice(arrayIndex(key, parent.length, false), 1)
  } else if (isObject(parent) && Object.hasOwn(parent, key)) {
    delete parent[key]
  } else {
    throw new JsonPatchError(`Cannot remove missing path "${key}"`)
  }
  return root
}

function applyOperation(root: unknown, operation: JsonPatchOperation): unknown {
  const path = parsePointer(operation.path)
  switch (operation.op) {
    case 'add':
      return addAt(root, path, structuredClone(operation.value))
    case 'remove':
      return removeAt(root, path)
    case 'replace': {
      read(root, path)
      if (path.length === 0) return structuredClone(operation.value)
      const { parent, key } = locate(root, path)
      const value = structuredClone(operation.value)
      if (Array.isArray(parent)) parent[arrayIndex(key, parent.length, false)] = value
      else (parent as JsonObject)[key] = value
      return root
    }
    case 'move': {
      const from = parsePointer(operation.from)
      const isInsideItself =
        path.length > from.length && from.every((segment, index) => segment === path[index])
      if (isInsideItself) throw new JsonPatchError('Cannot move a value into itself')
      const value = read(root, from)
      return addAt(removeAt(root, from), path, value)
    }
    case 'copy':
      return addAt(root, path, structuredClone(read(root, parsePointer(operation.from))))
    case 'test':
      if (!jsonEqual(read(root, path), operation.value)) {
        throw new JsonPatchError(`Test failed at "${operation.path}"`)
      }
      return root
  }
}

/** Applies a patch to a copy. The input is never changed, and any failure throws `JsonPatchError`. */
export function applyJsonPatch<T>(document: T, patch: JsonPatch): T {
  let result: unknown = structuredClone(document)
  for (const operation of patch) result = applyOperation(result, operation)
  return result as T
}
