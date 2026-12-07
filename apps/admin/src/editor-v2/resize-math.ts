import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from '@funa-cms/shared'
import { formatLength, GRID_SHARES, snapTo } from './length'

/**
 * What dragging a handle comes to. Each takes where the element started and how far the pointer has
 * moved, and gives what to store. Pure, so they can be tested without dragging anything.
 */

/**
 * A column's share of its row, in whole percent, snapped to a 12-column grid. `end` is the way the
 * column's far edge faces: the pointer moving toward it grows the column, in either reading direction.
 */
export function columnShare(
  startWidth: number,
  rowWidth: number,
  distance: number,
  rtl: boolean,
): number {
  if (rowWidth <= 0) return MIN_COLUMN_WIDTH
  const width = startWidth + (rtl ? -distance : distance)
  const share = snapTo((width / rowWidth) * 100, GRID_SHARES)
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, share))
}

/** A section's padding at one edge after dragging that edge: toward the middle makes it deeper. */
export function paddingAfterDrag(start: number, distance: number, edge: 'top' | 'bottom'): string {
  const px = Math.max(0, Math.round(start + (edge === 'top' ? distance : -distance)))
  return formatLength({ value: px, unit: 'px' }) ?? '0'
}

/** A picture's width after dragging its far corner, as a length the page keeps. Its height follows. */
export function widthAfterDrag(start: number, distance: number, rtl: boolean): string {
  const px = Math.max(16, Math.round(start + (rtl ? -distance : distance)))
  return formatLength({ value: px, unit: 'px' }) ?? '16px'
}

/** The heights of a spacer's named sizes, at 16 pixels to the rem. */
export const SPACER_HEIGHTS: Readonly<Record<string, number>> = {
  small: 16,
  medium: 40,
  large: 80,
  xlarge: 128,
}

/** The named spacer height nearest to a height in pixels. */
export function spacerSizeFor(height: number): string {
  let best = 'small'
  for (const [name, px] of Object.entries(SPACER_HEIGHTS)) {
    if (Math.abs(px - height) < Math.abs((SPACER_HEIGHTS[best] ?? 0) - height)) best = name
  }
  return best
}
