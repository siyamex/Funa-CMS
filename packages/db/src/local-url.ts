import { mkdirSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** The database used when `DATABASE_URL` is not set, so self-hosting needs no database setup. */
export const DEFAULT_DATABASE_URL = 'file:./data/site.db'

/** A relative path anchored to the repo root, as `prepareLocalUrl` does for database files. */
export const fromRepoRoot = (path: string): string =>
  isAbsolute(path) ? path : resolve(REPO_ROOT, path)

/**
 * Anchors a relative `file:` URL to the repo root, so the CLI and the server open the same file from
 * any working directory, and creates its folder. Other URLs pass through. Needs a filesystem, so it
 * is not for Workers.
 */
export function prepareLocalUrl(url: string): string {
  if (!url.startsWith('file:')) return url
  const path = decodeURIComponent(url.slice('file:'.length))
  const absolute = fromRepoRoot(path)
  mkdirSync(dirname(absolute), { recursive: true })
  return pathToFileURL(absolute).href
}
