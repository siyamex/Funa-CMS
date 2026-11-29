import { ApiError } from '../errors'

/** A position in a list ordered by a timestamp, with the id breaking ties between equal timestamps. */
export interface Cursor {
  at: number
  id: string
}

export const encodeCursor = (cursor: Cursor): string =>
  btoa(JSON.stringify(cursor)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

export function decodeCursor(value: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(atob(value.replaceAll('-', '+').replaceAll('_', '/')))
    const { at, id } = parsed as Partial<Cursor>
    if (typeof at === 'number' && Number.isFinite(at) && typeof id === 'string') return { at, id }
  } catch {
    // Reported below, together with cursors that parse but have the wrong shape.
  }
  throw new ApiError(400, 'invalid_cursor', 'The pagination cursor is not valid')
}
