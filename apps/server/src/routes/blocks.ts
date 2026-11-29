import { renderAst } from '@funa-cms/core-sdk'
import { devices, isPluginBlockType } from '@funa-cms/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { ApiError } from '../errors'
import { type AppEnv, requireActor, requireCapability } from '../middleware'
import { validate } from '../validation'

const previewBody = z.strictObject({
  type: z.string().max(64),
  attrs: z.record(z.string(), z.unknown()).default({}),
  device: z.enum(devices).optional(),
})

/**
 * Plugins' blocks, for the page builder: which the server can draw, and one drawn as the site would,
 * with its design for the device being previewed, so what's built is what visitors get.
 */
export const blockRoutes = new Hono<AppEnv>()
  .get('/', requireActor, (c) =>
    c.json({
      items: c
        .get('runtime')
        .content.listBlocks()
        .map((block) => ({ type: block.type, label: block.label, plugin: block.plugin })),
    }),
  )
  .post('/preview', requireCapability('post.create'), validate('json', previewBody), (c) => {
    const { content } = c.get('runtime')
    const { type, attrs, device } = c.req.valid('json')
    if (!isPluginBlockType(type) || !content.getBlock(type)) {
      throw new ApiError(404, 'block_not_found', 'No active plugin draws this block')
    }
    const checked = content.checkBlock(type, attrs)
    const html = renderAst(
      { type: 'doc', content: [{ type, attrs }] },
      {
        blocks: (each, values) => content.renderBlock(each, values),
        ...(device ? { device } : {}),
      },
    )
    return c.json({ html, problem: checked && !checked.ok ? checked.message : null })
  })
