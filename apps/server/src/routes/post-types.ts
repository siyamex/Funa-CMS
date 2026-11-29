import { Hono } from 'hono'
import { type AppEnv, requireActor } from '../middleware'

/**
 * The post types this site has, built-in and from plugins, so the admin can offer a screen for each.
 * Meta schemas stay on the server: they're Zod objects, and validation happens there anyway.
 */
export const postTypeRoutes = new Hono<AppEnv>().get('/', requireActor, (c) =>
  c.json({
    items: c
      .get('runtime')
      .content.listPostTypes()
      .map((type) => ({
        slug: type.slug,
        labels: type.labels,
        public: type.public,
        hierarchical: type.hierarchical,
        supports: type.supports,
        taxonomies: type.taxonomies,
      })),
  }),
)
