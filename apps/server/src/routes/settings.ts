import { Hono } from 'hono'
import { z } from 'zod'
import { cachedJson, cacheKey } from '../cache/respond'
import { cacheTags, invalidate } from '../cache/tags'
import { type AppEnv, currentActor, requireActor, requireCapability } from '../middleware'
import { getSetting, listSettings, readPublicSettings, updateSetting } from '../services/settings'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

const keyParam = z.object({ key: z.string().min(1).max(191) })
const updateBody = z.strictObject({
  value: z.unknown().refine((value) => value !== undefined, { error: 'A value is required' }),
})

export const settingsRoutes = new Hono<AppEnv>()
  .get('/public', (c) =>
    cachedJson(c, { key: cacheKey('settings.public'), tags: [cacheTags.settings] }, () =>
      readPublicSettings(c.get('runtime')),
    ),
  )
  .get('/', requireCapability('settings.manage'), async (c) =>
    c.json({ values: await listSettings(c.get('runtime')) }),
  )
  .get('/:key', requireCapability('settings.manage'), validate('param', keyParam), async (c) =>
    c.json(await getSetting(c.get('runtime'), c.req.valid('param').key)),
  )
  .put(
    '/:key',
    requireActor,
    validate('param', keyParam),
    validate('json', updateBody),
    async (c) =>
      c.json(
        await updateSetting(
          { runtime: c.get('runtime'), actor: currentActor(c), waitUntil: waitUntilFor(c) },
          c.req.valid('param').key,
          c.req.valid('json').value,
        ),
      ),
  )

/** What's installed and how each plugin is doing, so the admin can show why one failed to load. */
export const pluginRoutes = new Hono<AppEnv>().get('/', requireCapability('plugin.manage'), (c) => {
  const { installedPlugins, plugins } = c.get('runtime')
  const statuses = new Map(plugins.statuses().map((status) => [status.slug, status]))
  return c.json({
    items: installedPlugins.map(({ slug, name, version }) => ({
      slug,
      name,
      version,
      state: statuses.get(slug)?.state ?? ('inactive' as const),
      message: statuses.get(slug)?.message ?? null,
    })),
  })
})

/**
 * Empties the whole cache, for when the database was changed by hand or by a tool that bypasses the
 * API. Nothing is deleted: moving the `site` tag on makes every entry stale at once.
 */
export const cacheRoutes = new Hono<AppEnv>().post(
  '/purge',
  requireCapability('settings.manage'),
  async (c) => {
    await invalidate(c.get('runtime').handle, [cacheTags.site])
    return c.body(null, 204)
  },
)
