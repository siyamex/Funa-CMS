import { autoloadSettingsKeys, settingsDefaults } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import type { DatabaseHandle } from './adapters/types'
import { commonQueries } from './common'

const settingsRows = Object.entries(settingsDefaults).map(([key, value]) => ({
  key,
  value,
  autoload: (autoloadSettingsKeys as readonly string[]).includes(key),
}))

const taxonomyRows = [
  {
    slug: 'category',
    name: 'Categories',
    hierarchical: true,
    postTypes: ['post'],
  },
  {
    slug: 'tag',
    name: 'Tags',
    hierarchical: false,
    postTypes: ['post'],
  },
]

const DEFAULT_TERM = { taxonomy: 'category', slug: 'uncategorized', name: 'Uncategorized' }

/**
 * Inserts default settings and taxonomies. Safe to run repeatedly: it never overwrites a setting
 * the site owner has changed, and it does not use a transaction because D1 has none and each step
 * can be retried on its own. The first admin account comes from the server's setup route, because
 * Better-Auth owns password hashing.
 */
export async function seedDatabase(handle: DatabaseHandle): Promise<void> {
  const { db, schema } = commonQueries(handle)
  await db.insert(schema.settings).values(settingsRows).onConflictDoNothing()
  await db.insert(schema.taxonomies).values(taxonomyRows).onConflictDoNothing()
  const [category] = await db
    .select({ id: schema.taxonomies.id })
    .from(schema.taxonomies)
    .where(eq(schema.taxonomies.slug, DEFAULT_TERM.taxonomy))
  if (!category) throw new Error('Seeding failed: the category taxonomy is missing')
  await db
    .insert(schema.terms)
    .values({ taxonomyId: category.id, slug: DEFAULT_TERM.slug, name: DEFAULT_TERM.name })
    .onConflictDoNothing()
}
