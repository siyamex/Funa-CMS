import {
  createContentRegistry,
  createCoreValidators,
  createHookEngine,
  createPluginHost,
  type PluginDefinition,
} from '@funa-cms/core-sdk'
import type { DatabaseHandle } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { seedDatabase } from '@funa-cms/db/seed'
import { type Actor, settingsDefaults, settingsSchemas } from '@funa-cms/shared'
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../auth'
import type { ServerConfig } from '../config'
import { createRuntime, type Runtime } from '../runtime'
import { createFirstAdmin, needsSetup } from './first-admin'
import { updateSetting } from './settings'
import { applyStarter, type StarterReport } from './starters'

/**
 * Makes a site ready to use with a preset: the first admin, the preset switched on, and its starter in
 * the chosen language. Every step only adds what's missing, so running it again is safe. The database
 * must already be migrated.
 */

export class ProvisionError extends Error {}

const adminSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email('That isn’t an email address').max(254),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `The password needs at least ${MIN_PASSWORD_LENGTH} characters`)
    .max(MAX_PASSWORD_LENGTH),
})

export interface ProvisionOptions {
  handle: DatabaseHandle
  config: ServerConfig
  installedPlugins: readonly PluginDefinition[]
  preset: string
  language: string
  /** Needed only while the site has nobody. */
  admin?: { name: string; email: string; password: string } | undefined
  /** Only for a new site: an existing one keeps its own. */
  title?: string | undefined
  timezone?: string | undefined
  quiet?: boolean
}

export interface ProvisionReport {
  /** Null when the site already had its people. */
  adminCreated: { email: string } | null
  presetSwitchedOn: boolean
  starter: StarterReport
}

export function checkTimezone(timezone: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
  } catch {
    throw new ProvisionError(`“${timezone}” isn’t a timezone. Use a name such as Indian/Maldives.`)
  }
  return timezone
}

/** Loads the preset on its own, in memory, to see what it offers before the database is touched. */
async function checkPreset(
  installedPlugins: readonly PluginDefinition[],
  preset: string,
  language: string,
): Promise<void> {
  const plugin = installedPlugins.find((each) => each.slug === preset)
  if (!plugin) throw new ProvisionError(`There’s no plugin called “${preset}”.`)
  const content = createContentRegistry()
  const hooks = createHookEngine({ validators: createCoreValidators(content) })
  const host = createPluginHost({ hooks, content })
  await host.load({ installed: [plugin], active: [{ slug: preset, options: { language } }] })
  try {
    const starter = content.listStarters()[0]?.starter
    if (!starter) throw new ProvisionError(`“${preset}” offers no starter content.`)
    if (!starter.languages.some((each) => each.id === language)) {
      const offered = starter.languages.map((each) => each.id).join(', ')
      throw new ProvisionError(`“${preset}” has no “${language}” starter. It has: ${offered}.`)
    }
  } finally {
    await host.dispose()
  }
}

async function readSetting<K extends 'plugins.active' | 'site.general'>(
  handle: DatabaseHandle,
  key: K,
) {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
  const parsed = settingsSchemas[key].safeParse(row?.value)
  return (parsed.success ? parsed.data : settingsDefaults[key]) as z.output<
    (typeof settingsSchemas)[K]
  >
}

async function firstSuperAdmin(handle: DatabaseHandle): Promise<Actor> {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.role, 'super_admin'), eq(schema.users.banned, false)))
    .orderBy(asc(schema.users.createdAt))
    .limit(1)
  if (!row) throw new ProvisionError('This site has people but no super admin to act as.')
  return { id: row.id, role: 'super_admin' }
}

export async function provisionSite(options: ProvisionOptions): Promise<ProvisionReport> {
  const { handle, config, installedPlugins, preset, language, quiet = false } = options
  const timezone = options.timezone === undefined ? undefined : checkTimezone(options.timezone)
  const build = () => createRuntime({ handle, config, installedPlugins, quiet })
  // Everything asked for is checked before anything is written.
  await checkPreset(installedPlugins, preset, language)
  const fresh = await needsSetup({ handle })
  const parsedAdmin = fresh ? adminSchema.safeParse(options.admin) : null
  if (parsedAdmin && !parsedAdmin.success) {
    throw new ProvisionError(
      options.admin
        ? (parsedAdmin.error.issues[0]?.message ?? 'The admin’s details aren’t usable.')
        : 'A new site needs its admin’s email address.',
    )
  }

  await seedDatabase(handle)
  let runtime: Runtime = await build()
  try {
    let adminCreated: ProvisionReport['adminCreated'] = null
    if (parsedAdmin?.success) {
      const user = await createFirstAdmin(runtime, {
        ...parsedAdmin.data,
        siteTitle: options.title,
      })
      adminCreated = { email: user.email }
    }
    const actor = await firstSuperAdmin(handle)

    const active = await readSetting(handle, 'plugins.active')
    const presetSwitchedOn = !active.some((each) => each.slug === preset)
    if (presetSwitchedOn) {
      await updateSetting({ runtime, actor }, 'plugins.active', [
        ...active,
        { slug: preset, options: { language } },
      ])
      // A plugin's content types exist only once the site is started with it on.
      await runtime.plugins.dispose()
      runtime = await build()
    }

    const report = await applyStarter({ runtime, actor }, preset, language)

    if (timezone && adminCreated) {
      const general = await readSetting(handle, 'site.general')
      await updateSetting({ runtime, actor }, 'site.general', { ...general, timezone })
    }
    return { adminCreated, presetSwitchedOn, starter: report }
  } finally {
    await runtime.plugins.dispose()
  }
}
