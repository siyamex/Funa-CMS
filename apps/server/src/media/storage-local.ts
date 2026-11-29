import { createReadStream } from 'node:fs'
import { mkdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { assertSafeKey, type MediaStorage, UnsafeKeyError } from './storage'

const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'

/**
 * Files on the server's own disk, for Bun and Docker. Put the directory on a persistent volume: in a
 * container, anything else is lost on redeploy. Not available on Workers, which have no disk.
 */
export function createLocalStorage(root: string): MediaStorage {
  const base = resolve(root)

  const pathFor = (key: string) => {
    assertSafeKey(key)
    const path = resolve(base, key)
    // The key pattern already rules this out. Checked again so this driver is safe on its own.
    const inside = relative(base, path)
    if (inside.startsWith('..') || inside.startsWith(sep) || inside === '') {
      throw new UnsafeKeyError(`Refusing storage key "${key}"`)
    }
    return path
  }

  const info = async (path: string) => {
    try {
      const stats = await stat(path)
      if (!stats.isFile()) return null
      // Keys never change content, so size and modification time identify a version well enough.
      return {
        size: stats.size,
        etag: `"${stats.size.toString(16)}-${stats.mtimeMs.toString(16)}"`,
      }
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  return {
    provider: 'local',

    async put(key, bytes) {
      const path = pathFor(key)
      await mkdir(dirname(path), { recursive: true })
      // Written beside the target and renamed into place, so a reader never sees half a file.
      const partial = `${path}.${crypto.randomUUID()}.partial`
      try {
        await writeFile(partial, bytes)
        await rename(partial, path)
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      }
    },

    head: (key) => info(pathFor(key)),

    async get(key, range) {
      const path = pathFor(key)
      const found = await info(path)
      if (!found) return null
      if (range && range.length === 0) {
        return { ...found, body: new Blob([]).stream() }
      }
      const stream = createReadStream(
        path,
        range ? { start: range.offset, end: range.offset + range.length - 1 } : {},
      )
      return { ...found, body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array> }
    },

    async delete(keys) {
      await Promise.all(keys.map((key) => rm(pathFor(key), { force: true })))
      // The upload's own folder is left empty once its files are gone. Removing it is tidy, not vital.
      const folders = new Set(keys.map((key) => dirname(pathFor(key))))
      for (const folder of folders) {
        // Fails harmlessly if a file is still there.
        await rmdir(folder).catch(() => {})
      }
    },
  }
}

/** Where the local driver keeps files when `MEDIA_DIR` is unset, relative to the repo root. */
export const DEFAULT_MEDIA_DIR = join('data', 'media')
