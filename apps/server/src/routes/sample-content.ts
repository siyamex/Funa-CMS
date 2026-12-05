import { Hono } from 'hono'
import { type AppEnv, currentActor, requireCapability } from '../middleware'
import {
  addSampleContent,
  removeSampleContent,
  sampleContentStatus,
} from '../sample/sample-content'
import { waitUntilFor } from './wait-until'

/**
 * A demo site, added and taken away in one step each, for trying themes with content in them. It
 * publishes posts and pages and fills empty menus, so it takes what importing a site takes.
 */
export const sampleContentRoutes = new Hono<AppEnv>()
  .get('/', requireCapability('import.run'), async (c) =>
    c.json(await sampleContentStatus(c.get('runtime'))),
  )
  .post('/', requireCapability('import.run'), requireCapability('settings.manage'), async (c) => {
    const context = {
      runtime: c.get('runtime'),
      actor: currentActor(c),
      waitUntil: waitUntilFor(c),
    }
    return c.json(await addSampleContent(context), 201)
  })
  .delete('/', requireCapability('import.run'), requireCapability('settings.manage'), async (c) => {
    const context = {
      runtime: c.get('runtime'),
      actor: currentActor(c),
      waitUntil: waitUntilFor(c),
    }
    return c.json(await removeSampleContent(context))
  })
