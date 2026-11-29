import {
  identifierSchema,
  idSchema,
  slugSchema,
  taxonomySchema,
  taxonomyUpdateSchema,
  termCreateSchema,
  termUpdateSchema,
} from '@funa-cms/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { cachedJson, cacheKey } from '../cache/respond'
import { cacheTags } from '../cache/tags'
import { type AppEnv, currentActor, requireActor, requireCapability } from '../middleware'
import {
  createTaxonomy,
  createTerm,
  deleteTaxonomy,
  deleteTerm,
  getTaxonomy,
  getTerm,
  listTaxonomies,
  listTerms,
  updateTaxonomy,
  updateTerm,
} from '../services/taxonomies'
import { validate } from '../validation'

const slugParam = z.object({ slug: identifierSchema })
const idParam = z.object({ id: idSchema })
const termsQuery = z.object({
  parent: idSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: slugSchema.optional(),
})

export const taxonomyRoutes = new Hono<AppEnv>()
  .get('/', (c) =>
    cachedJson(c, { key: cacheKey('taxonomies'), tags: [cacheTags.terms] }, async () => ({
      items: await listTaxonomies(c.get('runtime')),
    })),
  )
  .post('/', requireCapability('taxonomy.manage'), validate('json', taxonomySchema), async (c) =>
    c.json(await createTaxonomy(c.get('runtime'), c.req.valid('json')), 201),
  )
  .get('/:slug', validate('param', slugParam), (c) => {
    const { slug } = c.req.valid('param')
    return cachedJson(c, { key: cacheKey('taxonomies.one', slug), tags: [cacheTags.terms] }, () =>
      getTaxonomy(c.get('runtime'), slug),
    )
  })
  .patch(
    '/:slug',
    requireCapability('taxonomy.manage'),
    validate('param', slugParam),
    validate('json', taxonomyUpdateSchema),
    async (c) =>
      c.json(
        await updateTaxonomy(c.get('runtime'), c.req.valid('param').slug, c.req.valid('json')),
      ),
  )
  .delete(
    '/:slug',
    requireCapability('taxonomy.manage'),
    validate('param', slugParam),
    async (c) => {
      await deleteTaxonomy(c.get('runtime'), c.req.valid('param').slug)
      return c.body(null, 204)
    },
  )
  .get('/:slug/terms', validate('param', slugParam), validate('query', termsQuery), async (c) => {
    const { parent, limit, after } = c.req.valid('query')
    const { slug } = c.req.valid('param')
    return cachedJson(
      c,
      { key: cacheKey('taxonomies.terms', slug, parent, limit, after), tags: [cacheTags.terms] },
      () => listTerms(c.get('runtime'), slug, { parentId: parent, limit, after }),
    )
  })
  .post(
    '/:slug/terms',
    requireActor,
    validate('param', slugParam),
    validate('json', termCreateSchema),
    async (c) =>
      c.json(
        await createTerm(
          c.get('runtime'),
          currentActor(c),
          c.req.valid('param').slug,
          c.req.valid('json'),
        ),
        201,
      ),
  )

export const termRoutes = new Hono<AppEnv>()
  .get('/:id', validate('param', idParam), (c) => {
    const { id } = c.req.valid('param')
    return cachedJson(c, { key: cacheKey('terms.one', id), tags: [cacheTags.terms] }, () =>
      getTerm(c.get('runtime'), id),
    )
  })
  .patch(
    '/:id',
    requireCapability('taxonomy.manage'),
    validate('param', idParam),
    validate('json', termUpdateSchema),
    async (c) =>
      c.json(await updateTerm(c.get('runtime'), c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/:id', requireCapability('taxonomy.manage'), validate('param', idParam), async (c) => {
    await deleteTerm(c.get('runtime'), c.req.valid('param').id)
    return c.body(null, 204)
  })
