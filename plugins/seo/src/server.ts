import { definePlugin, SDK_API_VERSION, z } from '@funa-cms/core-sdk'
import { applySeo } from './meta'
import { CHECKED_TYPES, FOCUS_KEY, MAX_FOCUS, SEO_SLUG, seoOptionsSchema } from './options'

/**
 * The SEO plugin's server half. It tunes every page's head through the `seo:metaTags` filter, and keeps
 * each post's focus keyphrase, which the admin's SEO check reads, in the post's meta.
 */
export const seoPlugin = definePlugin({
  slug: SEO_SLUG,
  name: 'SEO',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  options: seoOptionsSchema,
  setup({ hooks, content, options }) {
    hooks.addFilter('seo:metaTags', (tags, context) =>
      applySeo(
        tags,
        {
          post: context.post
            ? { title: context.post.title, meta: context.post.meta as Record<string, unknown> }
            : null,
          url: context.url,
          route: context.route,
        },
        options,
      ),
    )
    // Posts and pages: what people search for. The SEO check in the editor is offered for these.
    for (const type of CHECKED_TYPES) {
      content.extendPostMeta(type, { [FOCUS_KEY]: z.string().trim().max(MAX_FOCUS).optional() })
    }
  },
})

export default seoPlugin
