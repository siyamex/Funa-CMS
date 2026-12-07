import { type StarterContent, starterContentSchema } from '@funa-cms/core-sdk'
import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  type NavItem,
  newId,
  type SettingsKey,
  type SettingsValue,
  settingsDefaults,
  settingsSchemas,
} from '@funa-cms/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '../errors'
import { createPost, type SaveContext } from './posts'
import { updateSetting } from './settings'
import { createTerm, updateTaxonomy } from './taxonomies'

/**
 * Applies a plugin's starter content. It only ever adds: a page, term, menu or setting that's already
 * there is left exactly as it is. What's been dealt with is remembered, so running it again adds
 * nothing twice, and doesn't bring back what someone has since deleted. Everything goes through the
 * ordinary saves, with their checks and cache clearing.
 */

const stateSchema = z.object({
  version: z.number().int(),
  language: z.string(),
  appliedAt: z.string(),
  done: z.array(z.string()),
})
type StarterState = z.infer<typeof stateSchema>

export interface StarterReport {
  created: string[]
  /** Already there, or dealt with before, and left alone. */
  kept: string[]
}

/** `system.` keys are internal: the settings API neither shows nor changes them. */
const stateKey = (plugin: string) => `system.starter.${plugin}`

async function readRaw({ db, schema }: CommonQueries, key: string): Promise<unknown> {
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
  return row?.value
}

async function readSetting<K extends SettingsKey>(
  queries: CommonQueries,
  key: K,
): Promise<SettingsValue<K>> {
  const parsed = settingsSchemas[key].safeParse(await readRaw(queries, key))
  return (parsed.success ? parsed.data : settingsDefaults[key]) as SettingsValue<K>
}

async function readState(queries: CommonQueries, plugin: string): Promise<StarterState | null> {
  const parsed = stateSchema.safeParse(await readRaw(queries, stateKey(plugin)))
  return parsed.success ? parsed.data : null
}

async function writeState({ db, schema }: CommonQueries, plugin: string, value: StarterState) {
  await db
    .insert(schema.settings)
    .values({ key: stateKey(plugin), value, autoload: false })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value, updatedAt: new Date() },
    })
}

export async function listStarters({ runtime }: Pick<SaveContext, 'runtime'>) {
  const queries = commonQueries(runtime.handle)
  return Promise.all(
    runtime.content.listStarters().map(async ({ plugin, starter }) => {
      const state = await readState(queries, plugin)
      return {
        plugin,
        languages: starter.languages,
        version: starter.version,
        applied: state ? { at: state.appliedAt, language: state.language } : null,
      }
    }),
  )
}

export async function applyStarter(
  context: SaveContext & { actor: Actor },
  plugin: string,
  language: string,
): Promise<StarterReport> {
  const { runtime, actor } = context
  const offered = runtime.content.listStarters().find((each) => each.plugin === plugin)
  if (!offered) {
    throw new ApiError(404, 'no_starter', 'No active plugin of that name offers a starter')
  }
  if (!offered.starter.languages.some((each) => each.id === language)) {
    throw new ApiError(400, 'unknown_language', 'The starter has no such language')
  }
  const content: StarterContent = starterContentSchema.parse(offered.starter.build(language))
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const state: StarterState = {
    appliedAt: new Date().toISOString(),
    done: [],
    ...(await readState(queries, plugin)),
    version: offered.starter.version,
    language,
  }
  const done = new Set(state.done)
  const report: StarterReport = { created: [], kept: [] }

  /** Does one thing, unless it was dealt with before. `make` says whether it added anything. */
  const once = async (key: string, make: () => Promise<boolean>) => {
    if (done.has(key)) {
      report.kept.push(key)
      return
    }
    const added = await make()
    ;(added ? report.created : report.kept).push(key)
    done.add(key)
    // Saved after each, so a run that stops halfway carries on from there.
    state.done = [...done]
    await writeState(queries, plugin, state)
  }
  const set = <K extends SettingsKey>(key: K, value: SettingsValue<K>) =>
    updateSetting({ runtime, actor, waitUntil: context.waitUntil }, key, value)

  await once('language', async () => {
    const general = await readSetting(queries, 'site.general')
    const defaults = settingsDefaults['site.general']
    const untouched = general.locale === defaults.locale && general.direction === defaults.direction
    const next = {
      ...general,
      ...(untouched ? { locale: content.locale, direction: content.direction } : {}),
      ...(!general.tagline && content.tagline ? { tagline: content.tagline } : {}),
    }
    if (JSON.stringify(next) === JSON.stringify(general)) return false
    await set('site.general', next)
    return true
  })

  const { theme } = content
  if (theme) {
    await once('theme', async () => {
      const current = await readSetting(queries, 'theme.active')
      if (current.slug !== settingsDefaults['theme.active'].slug) return false
      await set('theme.active', { ...current, slug: theme })
      return true
    })
  }

  for (const { slug, name } of content.taxonomyNames) {
    await once(`taxonomy:${slug}`, async () => {
      const registered = runtime.content.listTaxonomies().find((each) => each.slug === slug)
      const [row] = await db
        .select({ name: schema.taxonomies.name })
        .from(schema.taxonomies)
        .where(eq(schema.taxonomies.slug, slug))
      if (!registered || !row || row.name !== registered.name || row.name === name) return false
      await updateTaxonomy(runtime, slug, { name })
      return true
    })
  }

  for (const term of content.terms) {
    await once(`term:${term.taxonomy}/${term.slug}`, async () => {
      const [found] = await db
        .select({ id: schema.terms.id })
        .from(schema.terms)
        .innerJoin(schema.taxonomies, eq(schema.terms.taxonomyId, schema.taxonomies.id))
        .where(and(eq(schema.taxonomies.slug, term.taxonomy), eq(schema.terms.slug, term.slug)))
      if (found) return false
      await createTerm(runtime, actor, term.taxonomy, {
        name: term.name,
        slug: term.slug,
        description: null,
        parentId: null,
        meta: {},
      })
      return true
    })
  }

  const pageId = async (slug: string): Promise<string | null> => {
    const [row] = await db
      .select({ id: schema.posts.id })
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.type, 'page'),
          eq(schema.posts.slug, slug),
          isNull(schema.posts.parentId),
        ),
      )
    return row?.id ?? null
  }
  for (const page of content.pages) {
    await once(`page:${page.slug}`, async () => {
      if (await pageId(page.slug)) return false
      await createPost(context, {
        type: 'page',
        slug: page.slug,
        title: page.title,
        contentAst: page.content,
        status: 'published',
        publishedAt: new Date(),
      } as Parameters<typeof createPost>[1])
      return true
    })
  }

  if (content.menu.length > 0) {
    await once('menu', async () => {
      const menus = await readSetting(queries, 'nav.menus')
      if ((menus['primary'] ?? []).length > 0) return false
      const items: NavItem[] = []
      for (const entry of content.menu) {
        let target: NavItem['target']
        if ('url' in entry) {
          target = { kind: 'url', url: entry.url }
        } else {
          const postId = await pageId(entry.page)
          if (!postId) continue
          target = { kind: 'post', postId }
        }
        items.push({
          id: newId(),
          label: entry.label,
          target,
          openInNewTab: false,
          children: [],
        })
      }
      if (items.length === 0) return false
      await set('nav.menus', { ...menus, primary: items })
      return true
    })
  }

  await writeState(queries, plugin, state)

  // The plugin's own language, so its labels follow the one chosen. Last, as it reloads the plugins.
  const active = await readSetting(queries, 'plugins.active')
  if (active.some((each) => each.slug === plugin && each.options?.['language'] !== language)) {
    await set(
      'plugins.active',
      active.map((each) =>
        each.slug === plugin ? { ...each, options: { ...each.options, language } } : each,
      ),
    )
  }
  return report
}
