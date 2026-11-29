import type { CommonQueries } from '@funa-cms/db/common'
import { type SettingsValue, settingsDefaults, settingsSchemas } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'

export type Reading = SettingsValue<'site.reading'>

/**
 * What the site's front address shows: a page chosen as the home page, and one that lists the posts
 * instead. A damaged value counts as neither, as if the setting had never been saved.
 */
export async function readReading({ db, schema }: CommonQueries): Promise<Reading> {
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'site.reading'))
  const parsed = settingsSchemas['site.reading'].safeParse(row?.value)
  return parsed.success ? parsed.data : settingsDefaults['site.reading']
}
