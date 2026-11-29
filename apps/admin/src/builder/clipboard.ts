import { type AstNode, astDocSchema } from '@funa-cms/shared'
import { CONTENT_TYPES, LISTING_TYPES, POST_TYPES, SITE_TYPES } from './model'

/**
 * The page builder's clipboard: elements copied on one page, to paste on another. It's kept in the
 * browser's storage for this site, so it lasts across pages and tabs, and isn't mixed up with text on
 * the system clipboard, which pasting into a text block still uses as normal.
 *
 * What's read back is checked as a document would be when saved, and only elements the builder places
 * are accepted, so a stale or tampered entry pastes nothing rather than something broken.
 */

export const CLIPBOARD_KEY = 'funa-cms:builder-clipboard'
const VERSION = 1
/** Far more than any real section; past it, the entry is refused rather than parsed. */
const MAX_LENGTH = 2_000_000

/** What may be copied and pasted: the builder's own elements, not parts of them like list items. */
const PASTEABLE = new Set([
  ...CONTENT_TYPES,
  ...SITE_TYPES,
  ...POST_TYPES,
  ...LISTING_TYPES,
  'section',
  'columns',
  'column',
  'button',
  'tab',
  'accordionItem',
  'savedSection',
  'formField',
])

/** The browser's storage, where it can be used: some private windows refuse it. */
function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

let fallback: string | null = null

export function writeClipboard(nodes: readonly AstNode[]): void {
  const text = JSON.stringify({ version: VERSION, nodes })
  fallback = text
  try {
    storage()?.setItem(CLIPBOARD_KEY, text)
  } catch {
    // Full or refused: the copy still works on this page, from memory.
  }
}

/** What was copied, checked, or null for nothing usable. */
export function readClipboard(): AstNode[] | null {
  let text: string | null = null
  try {
    text = storage()?.getItem(CLIPBOARD_KEY) ?? null
  } catch {
    text = null
  }
  return parseClipboard(text ?? fallback)
}

export function parseClipboard(text: string | null): AstNode[] | null {
  if (!text || text.length > MAX_LENGTH) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const { version, nodes } = raw as { version?: unknown; nodes?: unknown }
  if (version !== VERSION || !Array.isArray(nodes) || nodes.length === 0) return null
  const checked = astDocSchema.safeParse({ type: 'doc', content: nodes })
  if (!checked.success) return null
  const content = checked.data.content
  return content.every((node) => PASTEABLE.has(node.type)) ? content : null
}
