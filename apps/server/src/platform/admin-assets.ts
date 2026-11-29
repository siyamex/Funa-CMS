import { stat } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import type { AdminAssets } from '../routes/admin-app'

/** The admin build on the local disk, for the Bun server. */
export function createDirectoryAssets(dir: string): AdminAssets {
  const root = resolve(dir)
  return {
    async get(path) {
      const full = resolve(root, path)
      // The route only passes plain relative paths. Checked again so this is safe on its own.
      const inside = relative(root, full)
      if (inside === '' || inside.startsWith('..') || inside.startsWith(sep)) return null
      try {
        if (!(await stat(full)).isFile()) return null
      } catch {
        return null
      }
      const file = Bun.file(full)
      return new Response(file, { headers: { 'content-type': file.type } })
    },
  }
}

/** True when the folder holds a built admin, so the server can say clearly when it doesn't. */
export async function hasAdminBuild(dir: string): Promise<boolean> {
  try {
    return (await stat(resolve(dir, 'index.html'))).isFile()
  } catch {
    return false
  }
}
