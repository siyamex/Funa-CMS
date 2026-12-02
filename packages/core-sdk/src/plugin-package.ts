import { z } from 'zod'
import { coreActionHookNames, coreFilterHookNames } from './hook-catalog'
import { SDK_API_VERSION } from './plugin-host'
import { type ThemeSummary, themeCategories } from './theme'

/**
 * A plugin uploaded as a package: a `.zip` with `funa-plugin.json` at its root, or in the one folder
 * the zip holds, describing the plugin and what it needs, beside its server code, bundled into one
 * module. Checking a package never runs its code; it reads the manifest and the files, and says, in
 * words, what fits this site and what has to change.
 */

export const PLUGIN_MANIFEST = 'funa-plugin.json'
export const pluginPlatforms = ['bun', 'workers'] as const
export type PluginPlatform = (typeof pluginPlatforms)[number]

/** Limits on a package, so one can't fill the disk or the memory checking it. */
export const PLUGIN_PACKAGE_LIMITS = {
  /** The zip as uploaded. */
  zipBytes: 5 * 1024 * 1024,
  /** Everything in it, unpacked. */
  unpackedBytes: 20 * 1024 * 1024,
  files: 500,
  pathLength: 200,
} as const

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
/** A path inside the package: no going up, no absolute paths, no backslashes. */
const MODULE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_./-]{1,200}\.m?js$/

const slugSchema = z
  .string()
  .max(64)
  .regex(SLUG, 'Use lower-case letters, digits and single hyphens, such as "my-plugin"')

export const pluginManifestSchema = z.strictObject({
  slug: slugSchema,
  name: z.string().trim().min(1, 'Give the plugin a name').max(100),
  version: z.string().regex(VERSION, 'Use a version such as 1.0.0'),
  description: z.string().max(500).optional(),
  author: z.string().max(100).optional(),
  homepage: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional(),
  /** The `SDK_API_VERSION` the plugin was built against. */
  apiVersion: z.number().int().positive(),
  /** The server code: one ES module, its default export the `definePlugin` result. */
  server: z
    .string()
    .regex(MODULE_PATH, 'Name a .js or .mjs file inside the package, such as "server.js"'),
  requires: z
    .strictObject({
      /** Other plugins it needs, by slug. */
      plugins: z.array(slugSchema).max(20).default([]),
      /** Where it can run: on Bun (or Docker), on Cloudflare Workers, or both. */
      platforms: z.array(z.enum(pluginPlatforms)).min(1).max(2).default(['bun']),
      /** The hooks it adds callbacks to. */
      hooks: z.array(z.string().max(100)).max(100).default([]),
      /** What it expects of the active theme. */
      theme: z
        .strictObject({
          /** Menu locations it puts links in. */
          menus: z.array(z.string().max(64)).max(20).optional(),
          /** It lays things out right to left too, so the theme has to. */
          rtl: z.boolean().optional(),
          /** The kinds of theme it's made for. */
          categories: z.array(z.enum(themeCategories)).min(1).optional(),
        })
        .optional(),
    })
    .default({ plugins: [], platforms: ['bun'], hooks: [] }),
})
export type PluginManifest = z.output<typeof pluginManifestSchema>

export type PluginCheckStatus = 'pass' | 'warn' | 'fail'

/** One thing checked: what was found, and what to do about it when it isn't right. */
export interface PluginCheck {
  status: PluginCheckStatus
  title: string
  detail: string
  /** What to change for it to work. Null when nothing needs doing. */
  fix: string | null
}

const pass = (title: string, detail: string): PluginCheck => ({
  status: 'pass',
  title,
  detail,
  fix: null,
})
const warn = (title: string, detail: string, fix: string): PluginCheck => ({
  status: 'warn',
  title,
  detail,
  fix,
})
const fail = (title: string, detail: string, fix: string): PluginCheck => ({
  status: 'fail',
  title,
  detail,
  fix,
})

/** What each manifest field is for, so a problem with one says how to fix it. */
const FIELD_HELP: Record<string, string> = {
  slug: 'Set "slug" to a short id in lower case with hyphens, such as "contact-extras".',
  name: 'Set "name" to the name people see, such as "Contact extras".',
  version: 'Set "version" to a version such as "1.0.0".',
  apiVersion: `Set "apiVersion" to ${SDK_API_VERSION}, the plugin API this site has, and rebuild the plugin against @funa-cms/core-sdk.`,
  server:
    'Set "server" to the bundled server file inside the package, such as "server.js". Build it with: bun build src/server.ts --outfile server.js --target bun',
  homepage: 'Set "homepage" to an https:// address, or leave it out.',
  requires: 'See the plugin guide for what "requires" may hold.',
}

/**
 * The manifest, checked. A file that isn't JSON, or a field that's wrong, becomes a failed check
 * naming the field and the change to make.
 */
export function readManifest(text: string | null): {
  manifest: PluginManifest | null
  checks: PluginCheck[]
} {
  if (text === null) {
    return {
      manifest: null,
      checks: [
        fail(
          'No funa-plugin.json',
          'The package has no funa-plugin.json, at its top or in its one folder.',
          'Add a funa-plugin.json beside the server code, saying the plugin’s slug, name, version, apiVersion and server file. The plugin guide has an example.',
        ),
      ],
    }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return {
      manifest: null,
      checks: [
        fail(
          'funa-plugin.json isn’t valid JSON',
          error instanceof Error ? error.message : 'It couldn’t be read.',
          'Check it for a missing comma, quote or bracket, for example with a JSON validator.',
        ),
      ],
    }
  }
  const parsed = pluginManifestSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      manifest: null,
      checks: parsed.error.issues.map((issue) => {
        const field = String(issue.path[0] ?? '')
        const where = issue.path.length > 0 ? `“${issue.path.join('.')}”` : 'The manifest'
        const message =
          issue.code === 'unrecognized_keys'
            ? `has fields this site doesn’t know: ${issue.keys.join(', ')}`
            : issue.message
        return fail(
          `funa-plugin.json: ${where.replace(/^“|”$/g, '') || 'manifest'}`,
          `${where} ${message.charAt(0).toLowerCase()}${message.slice(1)}.`,
          FIELD_HELP[field] ??
            (issue.code === 'unrecognized_keys'
              ? 'Remove the fields it doesn’t know, or update this site if they’re from a newer version.'
              : 'Correct the field, following the plugin guide.'),
        )
      }),
    }
  }
  return {
    manifest: parsed.data,
    checks: [
      pass(
        'funa-plugin.json',
        `${parsed.data.name} ${parsed.data.version}${parsed.data.author ? `, by ${parsed.data.author}` : ''}.`,
      ),
    ],
  }
}

/** Whether the plugin was built for the plugin API this site has. */
export function checkApiVersion(manifest: PluginManifest): PluginCheck {
  if (manifest.apiVersion === SDK_API_VERSION) {
    return pass('Plugin API', `Built for version ${SDK_API_VERSION}, which this site has.`)
  }
  if (manifest.apiVersion < SDK_API_VERSION) {
    return fail(
      'Plugin API',
      `Built for version ${manifest.apiVersion}; this site has version ${SDK_API_VERSION}.`,
      `Update the plugin: rebuild it against the current @funa-cms/core-sdk and set "apiVersion" to ${SDK_API_VERSION}, or ask its author for a newer version.`,
    )
  }
  return fail(
    'Plugin API',
    `Built for version ${manifest.apiVersion}, newer than this site’s ${SDK_API_VERSION}.`,
    'Update Funa CMS to a version with that plugin API, or use an older version of the plugin.',
  )
}

const CORE_HOOKS: ReadonlySet<string> = new Set([...coreFilterHookNames, ...coreActionHookNames])
const CORE_PREFIXES = ['post:', 'seo:', 'comment:', 'media:', 'settings:']

/**
 * The hooks it uses. A core-looking hook this site doesn't have fails; any other may come from another
 * plugin, so it's only a warning.
 */
export function checkHooks(manifest: PluginManifest): PluginCheck[] {
  const hooks = manifest.requires.hooks
  if (hooks.length === 0) return []
  const unknown = hooks.filter((hook) => !CORE_HOOKS.has(hook))
  const missingCore = unknown.filter((hook) =>
    CORE_PREFIXES.some((prefix) => hook.startsWith(prefix)),
  )
  const fromPlugins = unknown.filter((hook) => !missingCore.includes(hook))
  const checks: PluginCheck[] = []
  if (missingCore.length > 0) {
    checks.push(
      fail(
        'Hooks',
        `It uses ${missingCore.map((hook) => `“${hook}”`).join(', ')}, which this version of Funa CMS doesn’t have.`,
        `Update Funa CMS, or change the plugin to use the hooks this site has: ${[...CORE_HOOKS].join(', ')}.`,
      ),
    )
  }
  if (fromPlugins.length > 0) {
    checks.push(
      warn(
        'Hooks from other plugins',
        `It uses ${fromPlugins.map((hook) => `“${hook}”`).join(', ')}, which only another plugin can provide.`,
        'Make sure the plugin that adds them is installed and on, and list it under "requires.plugins".',
      ),
    )
  }
  if (checks.length === 0) {
    checks.push(pass('Hooks', `Uses ${hooks.length} of this site’s hooks, all of which it has.`))
  }
  return checks
}

/** Whether the plugins it needs are here, and on. */
export function checkDependencies(
  manifest: PluginManifest,
  available: readonly { slug: string; name: string; active: boolean }[],
): PluginCheck[] {
  return manifest.requires.plugins.map((slug) => {
    const found = available.find((each) => each.slug === slug)
    if (!found) {
      return fail(
        `Needs “${slug}”`,
        `It needs the plugin “${slug}”, which isn’t installed.`,
        `Install “${slug}” first, then upload this one again.`,
      )
    }
    if (!found.active) {
      return warn(
        `Needs ${found.name}`,
        `${found.name} is installed but turned off.`,
        `Turn ${found.name} on under Plugins, before or after installing this one.`,
      )
    }
    return pass(`Needs ${found.name}`, `${found.name} is installed and on.`)
  })
}

/** Whether it can run where this site runs. */
export function checkPlatform(manifest: PluginManifest, platform: PluginPlatform): PluginCheck {
  const names: Record<PluginPlatform, string> = {
    bun: 'Bun or Docker',
    workers: 'Cloudflare Workers',
  }
  if (manifest.requires.platforms.includes(platform)) {
    return pass('Where it runs', `It runs on ${names[platform]}, as this site does.`)
  }
  return fail(
    'Where it runs',
    `It runs on ${manifest.requires.platforms.map((each) => names[each]).join(' and ')}, but this site runs on ${names[platform]}.`,
    `Use a version of the plugin made for ${names[platform]}, or run the site there.`,
  )
}

/**
 * Whether the active theme has what the plugin expects of it. A mismatch is a warning: the plugin may
 * still work, only not everywhere it means to.
 */
export function checkThemeFit(
  manifest: PluginManifest,
  theme: Pick<ThemeSummary, 'slug' | 'name' | 'menus' | 'category'> & { rtl?: boolean | undefined },
): PluginCheck[] {
  const wanted = manifest.requires.theme
  if (!wanted)
    return [pass('The theme', `It doesn’t ask anything of the theme, so ${theme.name} suits it.`)]
  const checks: PluginCheck[] = []
  const missingMenus = (wanted.menus ?? []).filter((menu) => !Object.hasOwn(theme.menus, menu))
  if (missingMenus.length > 0) {
    checks.push(
      warn(
        'Menu locations',
        `It puts links in the ${missingMenus.map((menu) => `“${menu}”`).join(', ')} menu, which ${theme.name} doesn’t show${
          Object.keys(theme.menus).length > 0
            ? ` (it has ${Object.keys(theme.menus).join(', ')})`
            : ''
        }.`,
        `Choose a theme with that menu location under Theme, or build your own header or footer with a Menu element for “${missingMenus[0]}”.`,
      ),
    )
  } else if ((wanted.menus ?? []).length > 0) {
    checks.push(pass('Menu locations', `${theme.name} shows the menus it uses.`))
  }
  if (wanted.rtl && !theme.rtl) {
    checks.push(
      warn(
        'Right to left',
        `It lays things out right to left, which ${theme.name} doesn’t say it supports.`,
        'Choose a theme marked RTL ready under Theme.',
      ),
    )
  }
  if (wanted.categories && !wanted.categories.includes(theme.category)) {
    checks.push(
      warn(
        'Kind of theme',
        `It’s made for ${wanted.categories.join(' or ')} themes; ${theme.name} is a ${theme.category} theme.`,
        `It may still work. For the best fit, choose a ${wanted.categories[0]} theme under Theme.`,
      ),
    )
  }
  if (checks.length === 0 || checks.every((check) => check.status === 'pass')) {
    checks.push(pass('The theme', `${theme.name} has what it needs.`))
  }
  return checks
}

/** Modules a plugin's server code may import without bundling them: the SDK and what it's built on. */
export const PLUGIN_PROVIDED_MODULES: readonly string[] = [
  '@funa-cms/core-sdk',
  '@funa-cms/shared',
  'zod',
]

/** The modules a script imports, by the names it imports them with. */
export function importedModules(code: string): string[] {
  const found = new Set<string>()
  const patterns = [
    /\bfrom\s*["']([^"'\n]+)["']/g,
    /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
    /(?:^|[;\s])import\s*["']([^"'\n]+)["']/g,
    /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) if (match[1]) found.add(match[1])
  }
  return [...found]
}

/**
 * Whether the server code can load here: every module it imports is in the package, provided by the
 * site, or built into the runtime; and it has a default export to install.
 */
export function checkServerCode(
  manifest: PluginManifest,
  files: ReadonlyMap<string, Uint8Array>,
  platform: PluginPlatform,
): PluginCheck[] {
  const entry = files.get(manifest.server)
  if (!entry) {
    return [
      fail(
        'Server code',
        `funa-plugin.json names “${manifest.server}”, which isn’t in the package.`,
        `Put the bundled server code at “${manifest.server}” in the package, or correct "server" to its path.`,
      ),
    ]
  }
  const code = new TextDecoder().decode(entry)
  const checks: PluginCheck[] = []
  const imports = importedModules(code)
  const base = manifest.server.includes('/')
    ? manifest.server.slice(0, manifest.server.lastIndexOf('/') + 1)
    : ''
  const missing: string[] = []
  const nodeOnly: string[] = []
  for (const name of imports) {
    if (name.startsWith('./') || name.startsWith('../')) {
      const resolved = new URL(name, `file:///${base}`).pathname.slice(1)
      if (!files.has(resolved) && !files.has(`${resolved}.js`) && !files.has(`${resolved}.mjs`)) {
        missing.push(name)
      }
    } else if (name.startsWith('node:') || name.startsWith('bun:')) {
      if (platform === 'workers' || name.startsWith('bun:')) nodeOnly.push(name)
    } else if (
      !PLUGIN_PROVIDED_MODULES.some((each) => name === each || name.startsWith(`${each}/`))
    ) {
      missing.push(name)
    }
  }
  if (missing.length > 0) {
    checks.push(
      fail(
        'Modules it imports',
        `It imports ${missing.map((name) => `“${name}”`).join(', ')}, which ${missing.length === 1 ? 'isn’t' : 'aren’t'} in the package or on this site.`,
        `Bundle them into the server file, for example: bun build src/server.ts --outfile ${manifest.server} --target bun --external @funa-cms/core-sdk --external zod`,
      ),
    )
  }
  if (nodeOnly.length > 0) {
    checks.push(
      fail(
        'Built-in modules',
        `It imports ${nodeOnly.map((name) => `“${name}”`).join(', ')}, which ${platform === 'workers' ? 'Cloudflare Workers doesn’t have' : 'only Bun’s own scripts have'}.`,
        'Use web standard APIs such as fetch and crypto.subtle instead, which every platform has.',
      ),
    )
  }
  if (!/\bexport\s+default\b|\bas\s+default\b/.test(code)) {
    checks.push(
      fail(
        'What it exports',
        'The server code has no default export, so there’s no plugin to install.',
        'End the server code with: export default definePlugin({ … }), with the same slug, version and apiVersion as funa-plugin.json.',
      ),
    )
  }
  if (checks.length === 0) {
    checks.push(
      pass(
        'Server code',
        `“${manifest.server}”, ${Math.max(1, Math.round(entry.length / 1024))} KB, imports only what this site provides.`,
      ),
    )
  }
  return checks
}
