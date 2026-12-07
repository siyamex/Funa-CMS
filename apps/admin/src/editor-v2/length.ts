import { LENGTH_PATTERN } from '@funa-cms/shared'

/**
 * Lengths as people type and drag them: "24", "24px", "1.5 rem", "50%". What the page keeps is a number
 * of at most four digits and one decimal, with a unit of px, rem, em, %, vw or vh, or a plain 0.
 */

export const UNITS = ['px', 'rem', 'em', '%', 'vw', 'vh'] as const
export type Unit = (typeof UNITS)[number]

export interface Length {
  value: number
  unit: Unit
}

/** The most a length may be, which is what four digits allow. */
export const MAX_LENGTH = 9999.9

/** A length read from text, or null if it isn't one. A bare number takes `fallback`'s unit. */
export function parseLength(text: string, fallback: Unit = 'px'): Length | null {
  const match = /^\s*(-?\d+(?:[.,]\d+)?)\s*(px|rem|em|%|vw|vh)?\s*$/i.exec(text)
  if (!match) return null
  const value = Number((match[1] as string).replace(',', '.'))
  if (!Number.isFinite(value)) return null
  return { value, unit: (match[2] ?? fallback).toLowerCase() as Unit }
}

/** A length as the page keeps it, to one decimal and within bounds; null when nothing sensible is left. */
export function formatLength({ value, unit }: Length): string | null {
  if (!Number.isFinite(value)) return null
  const rounded = Math.round(Math.min(MAX_LENGTH, Math.max(0, value)) * 10) / 10
  if (rounded === 0) return '0'
  const text = `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}${unit}`
  return LENGTH_PATTERN.test(text) ? text : null
}

/** What was stored, taken apart for the field: `24px` is 24 and px; `0` is 0 in whatever unit was last. */
export function splitLength(stored: string | undefined, fallback: Unit = 'px'): Length | null {
  if (stored === undefined || stored === '') return null
  return parseLength(stored, fallback)
}

/** The step one arrow key press or one notch of dragging moves a unit by. */
export const stepOf = (unit: Unit): number =>
  unit === 'rem' || unit === 'em' ? 0.1 : unit === 'px' ? 1 : 1

/**
 * The value after a nudge: by one step, ten with Shift, a tenth with Alt, never below nothing or past
 * what a length can be. Rounded so repeated nudges don't build up error such as 0.30000000000000004.
 */
export function nudged(
  length: Length,
  direction: 1 | -1,
  keys: { shift?: boolean; alt?: boolean } = {},
): Length {
  const step = stepOf(length.unit) * (keys.shift ? 10 : keys.alt ? 0.1 : 1)
  const value = Math.round((length.value + direction * step) * 100) / 100
  return { ...length, value: Math.min(MAX_LENGTH, Math.max(0, value)) }
}

/** The value after dragging a label by `distance` pixels: a notch per two pixels, ten times with Shift. */
export function scrubbed(
  start: Length,
  distance: number,
  keys: { shift?: boolean; alt?: boolean } = {},
): Length {
  const step = stepOf(start.unit) * (keys.shift ? 10 : keys.alt ? 0.1 : 1)
  const value = Math.round((start.value + Math.round(distance / 2) * step) * 100) / 100
  return { ...start, value: Math.min(MAX_LENGTH, Math.max(0, value)) }
}

/** A whole number within bounds, for opacity and angles, from text. Null when it isn't one. */
export function parseWhole(text: string, min: number, max: number): number | null {
  if (!/^\s*-?\d+\s*$/.test(text)) return null
  return Math.min(max, Math.max(min, Number(text)))
}

/** The nearest of a set of values, for snapping to a grid. */
export function snapTo(value: number, steps: readonly number[]): number {
  let best = steps[0] ?? value
  for (const step of steps) if (Math.abs(step - value) < Math.abs(best - value)) best = step
  return best
}

/** Column shares on a 12-column grid, as whole percentages: 8, 17, 25, 33, 42, 50, 58, 67, 75, 83, 92. */
export const GRID_SHARES: readonly number[] = Array.from({ length: 11 }, (_, n) =>
  Math.round(((n + 1) * 100) / 12),
)
