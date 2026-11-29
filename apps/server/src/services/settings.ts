import { commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  autoloadSettingsKeys,
  type Capability,
  can,
  containsNullCharacter,
  exceedsJsonDepth,
  isCoreSettingsKey,
  parseSetting,
  type SettingsValue,
  settingsDefaults,
  settingsKeySchema,
  settingsSchemas,
  siteIconTypes,
  themeStyleChoiceOf,
} from '@funa-cms/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { confirmsEmail } from '../auth'
import { cacheTags, invalidate } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { scheduleRedraw } from './plugin-redraw'

const MAX_JSON_DEPTH = 32
const MAX_PLUGIN_SETTING_BYTES = 64 * 1024
const PLUGIN_KEY_PATTERN = /^plugin\.[a-z][a-z0-9_-]*\.[a-z0-9_.-]+$/

const isPluginKey = (key: string) => PLUGIN_KEY_PATTERN.test(key)

/** Everything else, such as `system.*`, is internal bookkeeping that the API never exposes. */
const isManagedKey = (key: string) => isCoreSettingsKey(key) || isPluginKey(key)

const REQUIRED_CAPABILITY: Partial<Record<string, Capability>> = {
  'theme.active': 'theme.manage',
  'plugins.active': 'plugin.manage',
  // Set beside the inbox, by whoever reads what forms send.
  'forms.notify': 'form.manage',
  // CSS can change anything every page shows.
  'site.css': 'code.manage',
}

const unknownSetting = (key: string) =>
  new ApiError(404, 'setting_not_found', `There is no setting called "${key}"`)

/** What changing a setting takes: most need `settings.manage`, some something narrower or wider. */
export const capabilityForSetting = (key: string): Capability =>
  REQUIRED_CAPABILITY[key] ?? 'settings.manage'

function assertCanManage(actor: Actor, key: string): void {
  if (!can(actor.role, capabilityForSetting(key))) {
    throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
  }
}

export async function listSettings(runtime: Runtime) {
  const { db, schema } = commonQueries(runtime.handle)
  const rows = await db
    .select({ key: schema.settings.key, value: schema.settings.value })
    .from(schema.settings)
  const values: Record<string, unknown> = { ...settingsDefaults }
  for (const row of rows) {
    if (isManagedKey(row.key)) values[row.key] = row.value
  }
  return values
}

export async function getSetting(runtime: Runtime, key: string) {
  if (!isManagedKey(key)) throw unknownSetting(key)
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
  if (row) return { key, value: row.value }
  if (isCoreSettingsKey(key)) return { key, value: settingsDefaults[key] }
  throw unknownSetting(key)
}

function validateValue(runtime: Runtime, key: string, value: unknown): unknown {
  // Before the schema, whose recursive validation would overflow the stack on very deep input.
  if (exceedsJsonDepth(value, MAX_JSON_DEPTH)) {
    throw new ApiError(400, 'setting_too_deep', 'This value is nested too deeply')
  }
  if (containsNullCharacter(value)) {
    throw new ApiError(400, 'invalid_setting', 'This value must not contain null characters')
  }

  if (isCoreSettingsKey(key)) {
    const parsed = parseSetting(key, value)
    if (key === 'plugins.active') {
      const installed = new Set(runtime.installedPlugins.map((plugin) => plugin.slug))
      for (const { slug } of parsed as { slug: string }[]) {
        if (!installed.has(slug)) {
          throw new ApiError(400, 'unknown_plugin', `The plugin "${slug}" is not installed`)
        }
      }
    }
    return parsed
  }

  // Plugin settings have no schema here, so at least their size is bounded.
  const bytes = new TextEncoder().encode(JSON.stringify(value)).length
  if (bytes > MAX_PLUGIN_SETTING_BYTES) {
    throw new ApiError(400, 'setting_too_large', 'This value is too large')
  }
  return value
}

/** The pages a reading setting names must be pages, though they needn't be published yet. */
async function checkReading(runtime: Runtime, value: SettingsValue<'site.reading'>): Promise<void> {
  const ids = [value.homePage, value.postsPage].filter((id): id is string => id !== null)
  if (ids.length === 0) return
  const { db, schema } = commonQueries(runtime.handle)
  const found = await db
    .select({ id: schema.posts.id })
    .from(schema.posts)
    .where(and(inArray(schema.posts.id, ids), eq(schema.posts.type, 'page')))
  const known = new Set(found.map((row) => row.id))
  for (const [field, id] of [
    ['homePage', value.homePage],
    ['postsPage', value.postsPage],
  ] as const) {
    if (id !== null && !known.has(id)) {
      throw new ApiError(400, 'page_not_found', 'Choose one of the site’s pages', [
        { path: field, message: 'There is no such page' },
      ])
    }
  }
}

/** A site icon must be an image in the library, of a kind every browser shows in a tab. */
async function checkIcon(runtime: Runtime, value: SettingsValue<'site.icon'>): Promise<void> {
  if (value.mediaId === null) return
  const { db, schema } = commonQueries(runtime.handle)
  const [media] = await db
    .select({ mimeType: schema.media.mimeType })
    .from(schema.media)
    .where(eq(schema.media.id, value.mediaId))
  if (!media) {
    throw new ApiError(400, 'icon_not_found', 'Choose an image from the media library', [
      { path: 'mediaId', message: 'There is no such file' },
    ])
  }
  if (!(siteIconTypes as readonly string[]).includes(media.mimeType)) {
    throw new ApiError(
      400,
      'icon_not_image',
      'A site icon must be a PNG, JPEG, WebP or GIF image',
      [{ path: 'mediaId', message: 'This file isn’t one' }],
    )
  }
}

export async function updateSetting(
  context: {
    runtime: Runtime
    actor: Actor
    waitUntil?: ((work: Promise<unknown>) => void) | undefined
  },
  key: string,
  rawValue: unknown,
) {
  const { runtime, actor, waitUntil } = context
  if (!settingsKeySchema.safeParse(key).success || !isManagedKey(key)) throw unknownSetting(key)
  assertCanManage(actor, key)
  const value = validateValue(runtime, key, rawValue)
  if (key === 'site.reading') await checkReading(runtime, value as SettingsValue<'site.reading'>)
  if (key === 'site.icon') await checkIcon(runtime, value as SettingsValue<'site.icon'>)

  const { db, schema } = commonQueries(runtime.handle)
  const [previous] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
  const autoload = (autoloadSettingsKeys as readonly string[]).includes(key)
  await db
    .insert(schema.settings)
    .values({ key, value, autoload })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value, autoload, updatedAt: new Date() },
    })

  // Plugins can register content types, taxonomies and filters, and the theme decides what pages
  // show, so changing either clears every cached response. The site's CSS is only in the site's
  // pages, which are cached under the settings' tag.
  const changesEverything = key === 'plugins.active' || key === 'theme.active'
  // The home page's address becomes `/`, and a posts page starts listing, so posts' addresses move.
  const movesAddresses = key === 'site.reading'
  await invalidate(
    runtime.handle,
    changesEverything
      ? [cacheTags.settings, cacheTags.site]
      : movesAddresses
        ? [cacheTags.settings, cacheTags.allPosts, cacheTags.postLists]
        : [cacheTags.settings],
  )
  if (key === 'plugins.active') {
    runtime.requestReload()
    // Posts showing plugins' blocks are drawn again for the new set, by the scheduler.
    await scheduleRedraw(
      runtime,
      (value as SettingsValue<'plugins.active'>).map((plugin) => plugin.slug),
    )
  }
  runtime.hooks.deferAction(
    'settings:onChange',
    { key, value, previous: previous?.value ?? null, actor },
    waitUntil ? { waitUntil } : {},
  )
  return { key, value }
}

/**
 * What themes and the public site may read. It's built field by field, so a setting added later stays
 * private until someone chooses to expose it. A damaged value falls back to its default, because a typo
 * in one setting shouldn't take down every page.
 */
export async function readPublicSettings(runtime: Runtime) {
  const { db, schema } = commonQueries(runtime.handle)
  const keys = ['site.general', 'nav.menus', 'comments.policy', 'theme.active'] as const
  const rows = await db
    .select({ key: schema.settings.key, value: schema.settings.value })
    .from(schema.settings)
    .where(inArray(schema.settings.key, [...keys]))
  const stored = new Map(rows.map((row) => [row.key, row.value]))

  const read = <K extends (typeof keys)[number]>(key: K) => {
    const parsed = settingsSchemas[key].safeParse(stored.get(key))
    return (parsed.success ? parsed.data : settingsDefaults[key]) as (typeof settingsDefaults)[K]
  }

  return {
    site: read('site.general'),
    nav: read('nav.menus'),
    comments: { requireSignIn: read('comments.policy').requireSignIn },
    // Theme options can hold things like API keys, so only the name is public, and the palette, fonts
    // and accent chosen, which every page's styles show anyway.
    theme: {
      slug: read('theme.active').slug,
      style: themeStyleChoiceOf(read('theme.active').options),
    },
    // What the sign-in pages offer: links by email, signing up, and whether sign-ups confirm first.
    accounts: {
      email: !!runtime.config.mail,
      signUp: runtime.config.allowRegistration,
      confirmEmail: confirmsEmail(runtime.config),
    },
  }
}
