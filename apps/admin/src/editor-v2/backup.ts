import { type AstDoc, astDocSchema } from '@funa-cms/shared'

/**
 * A copy of the page kept in this browser while it has changes the server doesn't, so a closed tab, a
 * crash or a lost connection doesn't lose work. It's only ever a safety net: the server's copy is the
 * page, and this is offered back, never applied on its own. Storage can be missing, full or blocked,
 * so every use is guarded and the editor works the same without it.
 */

export interface Backup {
  /** When it was taken, as milliseconds since 1970. */
  at: number
  /** The version of the post it was made from, to tell a stale copy from a current one. */
  version: number
  doc: AstDoc
}

interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const PREFIX = 'funa.editor.backup.'
/** The most a copy may weigh. Browsers allow about 5 MB for everything on the site. */
export const MAX_BACKUP_CHARS = 2_000_000

const keyFor = (postId: string | null) => `${PREFIX}${postId ?? 'new'}`

/** The browser's storage, or nothing where it isn't allowed. */
export function browserStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Keeps a copy. Returns false when it couldn't: too big, storage full, or storage unavailable. */
export function saveBackup(
  store: Store | null,
  postId: string | null,
  version: number,
  doc: AstDoc,
  now: number = Date.now(),
): boolean {
  if (!store) return false
  try {
    const text = JSON.stringify({ at: now, version, doc } satisfies Backup)
    if (text.length > MAX_BACKUP_CHARS) return false
    store.setItem(keyFor(postId), text)
    return true
  } catch {
    return false
  }
}

/** The copy kept for a page, if there is one and it's a page. Anything else is treated as none. */
export function readBackup(store: Store | null, postId: string | null): Backup | null {
  if (!store) return null
  try {
    const text = store.getItem(keyFor(postId))
    if (!text) return null
    const value = JSON.parse(text) as Partial<Backup>
    if (typeof value.at !== 'number' || typeof value.version !== 'number') return null
    const doc = astDocSchema.safeParse(value.doc)
    return doc.success ? { at: value.at, version: value.version, doc: doc.data } : null
  } catch {
    return null
  }
}

export function clearBackup(store: Store | null, postId: string | null) {
  try {
    store?.removeItem(keyFor(postId))
  } catch {
    // Nothing to do: a copy that can't be removed is offered again, and can be discarded then.
  }
}

/**
 * The copy worth offering: one that differs from the page as it was opened, and that was made from
 * this version of it or later. A copy of an older version would put back changes someone else has
 * since replaced, so it's not offered as an ordinary restore.
 */
export function offerable(backup: Backup | null, opened: AstDoc, version: number): Backup | null {
  if (!backup) return null
  if (JSON.stringify(backup.doc) === JSON.stringify(opened)) return null
  return backup.version >= version ? backup : null
}
