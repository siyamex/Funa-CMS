import { describe, expect, test } from 'bun:test'
import type { NavItem } from '@funa-cms/shared'
import {
  blockEnd,
  moveDown,
  moveUp,
  normalize,
  type Row,
  removeBlock,
  shift,
  toRows,
  toTree,
} from '../src/settings/menus'

const item = (id: string, children: NavItem[] = []): NavItem => ({
  id,
  label: id,
  target: { kind: 'url', url: `/${id}` },
  openInNewTab: false,
  children,
})

/** A menu written as `id:depth` pairs, which is easy to read in assertions. */
const shape = (rows: readonly Row[]) => rows.map((row) => `${row.item.id}:${row.depth}`)

const menu = [
  item('home'),
  item('about', [item('team'), item('history', [item('1990s')])]),
  item('contact'),
]

describe('menu rows', () => {
  test('flatten to rows with depths and back without loss', () => {
    const rows = toRows(menu)
    expect(shape(rows)).toEqual([
      'home:0',
      'about:0',
      'team:1',
      'history:1',
      '1990s:2',
      'contact:0',
    ])
    expect(toTree(rows)).toEqual(menu)
  })

  test('a block is a row and everything under it', () => {
    const rows = toRows(menu)
    expect(blockEnd(rows, 1)).toBe(5)
    expect(blockEnd(rows, 3)).toBe(5)
    expect(blockEnd(rows, 0)).toBe(1)
  })

  test('moving carries the children along, and stops at the edge of the parent', () => {
    const rows = toRows(menu)
    expect(shape(moveUp(rows, 5))).toEqual([
      'home:0',
      'contact:0',
      'about:0',
      'team:1',
      'history:1',
      '1990s:2',
    ])
    expect(shape(moveDown(rows, 0))).toEqual([
      'about:0',
      'team:1',
      'history:1',
      '1990s:2',
      'home:0',
      'contact:0',
    ])
    // `team` is the first child, so it can't move up out of `about`, and `history` is the last.
    expect(shape(moveUp(rows, 2))).toEqual(shape(rows))
    expect(shape(moveDown(rows, 3))).toEqual(shape(rows))
    expect(shape(moveUp(rows, 3))).toEqual([
      'home:0',
      'about:0',
      'history:1',
      '1990s:2',
      'team:1',
      'contact:0',
    ])
  })

  test('indenting needs something above to sit under, and respects the depth limit', () => {
    const rows = toRows(menu)
    expect(shape(shift(rows, 0, 1))).toEqual(shape(rows))
    expect(shape(shift(rows, 5, 1))).toEqual([
      'home:0',
      'about:0',
      'team:1',
      'history:1',
      '1990s:2',
      'contact:1',
    ])
    expect(shape(shift(rows, 3, -1))).toEqual([
      'home:0',
      'about:0',
      'team:1',
      'history:0',
      '1990s:1',
      'contact:0',
    ])
    expect(shape(shift(rows, 0, -1))).toEqual(shape(rows))
    // Indenting an item takes its children one level deeper with it.
    const family = toRows([item('a'), item('b', [item('c')])])
    expect(shape(shift(family, 1, 1))).toEqual(['a:0', 'b:1', 'c:2'])

    const deep = normalize(
      Array.from({ length: 9 }, (_, depth) => ({ item: { ...item(`d${depth}`) }, depth })),
    )
    expect(Math.max(...deep.map((row) => row.depth))).toBe(7)
    expect(shape(shift(deep, 8, 1))).toEqual(shape(deep))
  })

  test('removing takes the children too, and the rest stays valid', () => {
    const rows = toRows(menu)
    expect(shape(removeBlock(rows, 1))).toEqual(['home:0', 'contact:0'])
    // Removing the first row lifts what was under it to the top level.
    const nested = toRows([item('a', [item('b')])])
    expect(shape(removeBlock(nested, 0))).toEqual([])
    expect(shape(normalize([{ item: item('x'), depth: 3 }]))).toEqual(['x:0'])
  })
})
