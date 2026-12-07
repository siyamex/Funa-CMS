import type { EditorError } from '@funa-cms/shared'

/** How many reports one person may add to the log in a minute, so a fault in a loop can't fill it. */
export const REPORTS_PER_MINUTE = 10

const windows = new Map<string, { started: number; count: number }>()

/**
 * Writes a report to the log, as one line: what the browser sent is quoted, so it can't pretend to be
 * lines of the server's own. Returns whether it was written.
 */
export function noteReport(userId: string, report: EditorError, now = Date.now()): boolean {
  let window = windows.get(userId)
  if (!window || now - window.started >= 60_000) {
    window = { started: now, count: 0 }
    windows.set(userId, window)
  }
  window.count += 1
  if (window.count > REPORTS_PER_MINUTE) return false
  console.error(`[editor] ${JSON.stringify({ user: userId, ...report })}`)
  return true
}
