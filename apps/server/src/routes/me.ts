import { can, capabilities, editorErrorSchema } from '@funa-cms/shared'
import { Hono } from 'hono'
import { type AppEnv, currentActor, requireActor } from '../middleware'
import { noteReport } from '../services/editor-errors'
import { validate } from '../validation'

/**
 * Who's signed in, or `null` for nobody. Not being signed in is an answer here, not an error, so the
 * admin's sign-in page can ask without the browser logging a failed request, as Better-Auth's own
 * session check does.
 */
export const meRoutes = new Hono<AppEnv>()
  // A failure in the visual editor, written to the server's log so whoever runs the site can see it.
  .post('/editor-error', requireActor, validate('json', editorErrorSchema), (c) => {
    noteReport(currentActor(c).id, c.req.valid('json'))
    return c.body(null, 204)
  })
  .get('/', (c) => {
    const actor = c.get('actor')
    if (!actor) return c.json(null)
    const user = c.get('user')
    const { plugins } = c.get('runtime')
    return c.json({
      id: actor.id,
      role: actor.role,
      name: user?.name ?? '',
      email: user?.email ?? '',
      image: user?.image ?? null,
      // Lets the admin hide what this user can't do. The API still enforces every permission.
      capabilities: capabilities.filter((capability) => can(actor.role, capability)),
      // The admin loads the browser half only of plugins whose server half is running, so a disabled
      // plugin's panels don't appear. Only signed-in users learn which plugins a site runs.
      plugins: plugins
        .statuses()
        .filter((status) => status.state === 'active')
        .map((status) => status.slug),
    })
  })
