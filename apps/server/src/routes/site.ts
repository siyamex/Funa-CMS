import type { ThemePage } from '@funa-cms/core-sdk'
import { identifierSchema, themeLayoutSchema, themeStyleChoiceSchema } from '@funa-cms/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { cachedJson, cacheKey } from '../cache/respond'
import { cacheTags } from '../cache/tags'
import { type AppEnv, requireCapability } from '../middleware'
import { signStylePreview } from '../services/previews'
import { type SitePage, sitePage } from '../services/site'
import { validate } from '../validation'

const pageQuery = z.object({
  path: z
    .string()
    .max(2048)
    .refine((path) => path.startsWith('/'), 'Must start with a slash'),
  /** Which page of a post's comments to include. */
  commentPage: z.coerce.number().int().min(1).max(10_000).default(1),
  /** A preview link's token, from `?preview=` on the website's address. */
  preview: z.string().max(200).optional(),
  /** A look signed by `POST /api/site/style-preview`, from `?style-preview=`. */
  stylePreview: z.string().max(8192).optional(),
})

const stylePreviewBody = z.strictObject({
  theme: identifierSchema,
  // The look, and the arrangement of the theme's pages, as the theme editor has them.
  options: themeStyleChoiceSchema.extend({ layout: themeLayoutSchema.optional() }),
})

/**
 * For themes: one request per page, answered from the cache. Any published change, menu or term edit
 * clears it, because a page can show any of them: a list, a menu link, a category. Previews are never
 * cached: they show what isn't public, and a link can be stopped at any moment.
 */
export const siteRoutes = new Hono<AppEnv>()
  .get('/page', validate('query', pageQuery), async (c) => {
    const { path, commentPage, preview, stylePreview } = c.req.valid('query')
    if (preview !== undefined || stylePreview !== undefined) {
      const page = await sitePage(c.get('runtime'), path, { commentPage, preview, stylePreview })
      c.header('cache-control', 'private, no-store')
      c.header('x-robots-tag', 'noindex, nofollow')
      return c.json(page)
    }
    return cachedJson(
      c,
      {
        key: cacheKey('site.page', path, commentPage),
        tags: [
          cacheTags.settings,
          cacheTags.postLists,
          cacheTags.allPosts,
          cacheTags.terms,
          cacheTags.allComments,
        ],
      },
      () => sitePage(c.get('runtime'), path, { commentPage }),
    )
  })
  /**
   * A token for showing the website in a theme and style that aren't saved yet, for the live preview
   * on the Theme page. It lasts half an hour, and only someone who could save the look can get one.
   */
  .post(
    '/style-preview',
    requireCapability('theme.manage'),
    validate('json', stylePreviewBody),
    async (c) => {
      const { theme, options } = c.req.valid('json')
      return c.json(
        await signStylePreview(c.get('runtime'), {
          slug: theme,
          options,
          ...(options.layout ? { layout: options.layout } : {}),
        }),
        201,
      )
    },
  )

/** Fails to compile if what this route sends drifts from the types themes are written against. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T
/** A value as `JSON.stringify` sends it. Dates become ISO strings; a field left undefined is omitted. */
type Wire<T> = T extends Date
  ? string
  : T extends readonly (infer Item)[]
    ? Wire<Item>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T
export type ThemeContractHolds = Assert<Same<Wire<SitePage>, ThemePage>>
