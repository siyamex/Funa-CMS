import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  PLUGIN_MANIFEST,
  type PluginDefinition,
  type PluginManifest,
  type PluginPlatform,
  pluginManifestSchema,
} from '@funa-cms/core-sdk'

/** An uploaded plugin as kept on disk. */
export interface UploadedPlugin {
  slug: string
  name: string
  version: string
}

/** Why an uploaded plugin didn't load, for the admin to show. */
export interface UploadProblem {
  slug: string
  message: string
}

/** Thrown when an upload can't be installed, with what to change. */
export class InstallError extends Error {
  override name = 'InstallError'
  constructor(
    message: string,
    readonly fix: string,
  ) {
    super(message)
  }
}

/**
 * Where uploaded plugins live, and how they're loaded. On Bun each is a folder of its own, under a
 * folder named for its version and when it came, with `current.json` saying which is in use; a new
 * version is a new folder, so its code is imported afresh, and the old one goes once the new one loads.
 * Workers can't load code after deploy, so there it's `null`, and the admin says so.
 */
export interface PluginUploadStore {
  readonly platform: PluginPlatform
  /** Whether uploads are installed here. Checking a package works either way. */
  readonly installsAllowed: boolean
  list(): Promise<UploadedPlugin[]>
  /** Every uploaded plugin's code, for the plugin host, and those that wouldn't load. */
  load(): Promise<{ plugins: PluginDefinition[]; problems: UploadProblem[] }>
  install(manifest: PluginManifest, files: ReadonlyMap<string, Uint8Array>): Promise<UploadedPlugin>
  remove(slug: string): Promise<boolean>
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Whether the module's default export is the plugin its manifest describes. */
function definitionProblem(value: unknown, manifest: PluginManifest): string | null {
  if (typeof value !== 'object' || value === null) {
    return 'Its server code doesn’t export a plugin as its default export.'
  }
  const plugin = value as Partial<PluginDefinition>
  const differs: string[] = []
  if (plugin.slug !== manifest.slug) differs.push(`slug “${String(plugin.slug)}”`)
  if (plugin.version !== manifest.version) differs.push(`version “${String(plugin.version)}”`)
  if (plugin.apiVersion !== manifest.apiVersion)
    differs.push(`apiVersion ${String(plugin.apiVersion)}`)
  if (differs.length > 0) {
    return `Its code says ${differs.join(', ')}, which differs from funa-plugin.json.`
  }
  if (typeof plugin.setup !== 'function') return 'Its plugin has no setup function.'
  if (typeof plugin.name !== 'string' || plugin.name.trim() === '') return 'Its plugin has no name.'
  return null
}

export function createPluginUploadStore(options: {
  root: string
  installsAllowed: boolean
}): PluginUploadStore {
  const root = resolve(options.root)
  const inside = (...parts: string[]) => {
    const path = resolve(root, ...parts)
    if (path !== root && !path.startsWith(root + sep))
      throw new Error('A path left the plugins folder')
    return path
  }

  /** The version folder in use for a slug, and its manifest, or null. */
  async function current(
    slug: string,
  ): Promise<{ folder: string; manifest: PluginManifest } | null> {
    try {
      const pointer = JSON.parse(await readFile(inside(slug, 'current.json'), 'utf8')) as {
        folder?: unknown
      }
      if (typeof pointer.folder !== 'string' || !/^[0-9a-z.+-]{1,120}$/i.test(pointer.folder)) {
        return null
      }
      const manifest = pluginManifestSchema.safeParse(
        JSON.parse(await readFile(inside(slug, pointer.folder, PLUGIN_MANIFEST), 'utf8')),
      )
      return manifest.success ? { folder: pointer.folder, manifest: manifest.data } : null
    } catch {
      return null
    }
  }

  async function slugs(): Promise<string[]> {
    try {
      const entries = await readdir(root, { withFileTypes: true })
      return entries
        .filter((entry) => entry.isDirectory() && SLUG.test(entry.name))
        .map((entry) => entry.name)
    } catch {
      return []
    }
  }

  async function importDefinition(slug: string, folder: string, manifest: PluginManifest) {
    const url = pathToFileURL(inside(slug, folder, manifest.server)).href
    const module = (await import(url)) as { default?: unknown }
    const problem = definitionProblem(module.default, manifest)
    if (problem)
      throw new InstallError(
        problem,
        'Make the code’s definePlugin({ … }) match funa-plugin.json, and export it as the default.',
      )
    return module.default as PluginDefinition
  }

  return {
    platform: 'bun',
    installsAllowed: options.installsAllowed,

    async list() {
      const found: UploadedPlugin[] = []
      for (const slug of await slugs()) {
        const here = await current(slug)
        if (here) found.push({ slug, name: here.manifest.name, version: here.manifest.version })
      }
      return found.sort((a, b) => a.name.localeCompare(b.name))
    },

    async load() {
      const plugins: PluginDefinition[] = []
      const problems: UploadProblem[] = []
      for (const slug of await slugs()) {
        const here = await current(slug)
        if (!here) {
          problems.push({ slug, message: 'Its files are incomplete. Upload it again.' })
          continue
        }
        try {
          plugins.push(await importDefinition(slug, here.folder, here.manifest))
        } catch (error) {
          problems.push({
            slug,
            message:
              error instanceof Error ? `It didn’t load: ${error.message}` : 'It didn’t load.',
          })
        }
      }
      return { plugins, problems }
    },

    async install(manifest, files) {
      if (!options.installsAllowed) {
        throw new InstallError(
          'This server doesn’t install uploaded plugins.',
          'Set PLUGIN_UPLOADS=true where the server runs, and restart it.',
        )
      }
      const folder = `${manifest.version}-${Date.now().toString(36)}`
      const target = inside(manifest.slug, folder)
      await mkdir(target, { recursive: true })
      try {
        for (const [name, content] of files) {
          const path = inside(manifest.slug, folder, ...name.split('/'))
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, content)
        }
        // Loaded once here, so a plugin that can't be is never put in use.
        await importDefinition(manifest.slug, folder, manifest)
      } catch (error) {
        await rm(target, { recursive: true, force: true })
        if (error instanceof InstallError) throw error
        throw new InstallError(
          `Its code didn’t load: ${error instanceof Error ? error.message : String(error)}`,
          'Run the plugin’s server file with Bun on its own to see the error, fix it, and upload it again.',
        )
      }
      const pointer = inside(manifest.slug, 'current.json')
      await writeFile(`${pointer}.next`, JSON.stringify({ folder }))
      await rename(`${pointer}.next`, pointer)
      // Older versions go, now the new one is in use.
      for (const entry of await readdir(inside(manifest.slug), { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name !== folder) {
          await rm(inside(manifest.slug, entry.name), { recursive: true, force: true })
        }
      }
      return { slug: manifest.slug, name: manifest.name, version: manifest.version }
    },

    async remove(slug) {
      if (!SLUG.test(slug)) return false
      const here = await current(slug)
      const exists = (await slugs()).includes(slug)
      if (!exists) return false
      await rm(inside(slug), { recursive: true, force: true })
      return here !== null || exists
    },
  }
}

/**
 * The site's own plugins with the uploaded ones that load, for the plugin host. An upload with the
 * slug of one in the code is left out, and said so.
 */
export async function withUploadedPlugins(
  codePlugins: readonly PluginDefinition[],
  store: PluginUploadStore | null,
): Promise<{ installedPlugins: PluginDefinition[]; problems: UploadProblem[] }> {
  if (!store) return { installedPlugins: [...codePlugins], problems: [] }
  const uploaded = await store.load()
  const own = new Set(codePlugins.map((plugin) => plugin.slug))
  const problems = [...uploaded.problems]
  for (const plugin of uploaded.plugins) {
    if (own.has(plugin.slug)) {
      problems.push({
        slug: plugin.slug,
        message:
          'A plugin of the same name is installed with the site’s code, so this one is left out.',
      })
    }
  }
  return {
    installedPlugins: [
      ...codePlugins,
      ...uploaded.plugins.filter((plugin) => !own.has(plugin.slug)),
    ],
    problems,
  }
}
