import { basename, resolve, sep } from 'node:path'
import { MediaFetchError, type MediaFetcher } from './media-download'

/**
 * Reads files from a copy of the old site's `wp-content/uploads` folder, for when the site is offline
 * or slow. A file the folder doesn't have is handed to `fallback`. Needs a filesystem, so it's for the
 * command line, not Workers.
 */
export function createUploadsFolderFetcher(
  folder: string,
  options: { maxBytes: number; fallback: MediaFetcher },
): MediaFetcher {
  const root = resolve(folder)
  return async (address) => {
    let path: string
    try {
      path = decodeURIComponent(new URL(address).pathname)
    } catch {
      return options.fallback(address)
    }
    const at = path.lastIndexOf('/uploads/')
    if (at < 0) return options.fallback(address)
    const file = resolve(root, path.slice(at + '/uploads/'.length))
    // `..` in an address must not reach outside the folder.
    if (!file.startsWith(root + sep)) {
      throw new MediaFetchError('Its address points outside the uploads folder.')
    }
    const handle = Bun.file(file)
    if (!(await handle.exists())) return options.fallback(address)
    if (handle.size > options.maxBytes) {
      throw new MediaFetchError(
        `It’s larger than the ${Math.round(options.maxBytes / (1024 * 1024))} MB uploads may be here (MEDIA_MAX_UPLOAD_MB).`,
      )
    }
    return { bytes: new Uint8Array(await handle.arrayBuffer()), filename: basename(file) }
  }
}
