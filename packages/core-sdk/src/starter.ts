import {
  astDocSchema,
  identifierSchema,
  localeSchema,
  safeUrlSchema,
  slugSchema,
  textDirectionSchema,
} from '@funa-cms/shared'
import { z } from 'zod'

/**
 * What a plugin offers to set a new site up with: pages, terms, a menu and a few settings, in each
 * language it speaks. It's data only. The server applies it when someone asks, adding what isn't there
 * and never changing what is.
 */

const name = z.string().trim().min(1).max(200)

export const starterContentSchema = z.strictObject({
  locale: localeSchema,
  direction: textDirectionSchema,
  /** A theme suited to the language, chosen only if the site still has the default one. */
  theme: identifierSchema.optional(),
  /** Used only if the site has none. */
  tagline: z.string().trim().max(300).optional(),
  /** What the plugin's taxonomies are called in this language, if nobody has renamed them. */
  taxonomyNames: z.array(z.strictObject({ slug: identifierSchema, name })).default([]),
  terms: z
    .array(z.strictObject({ taxonomy: identifierSchema, slug: slugSchema, name }))
    .default([]),
  pages: z
    .array(z.strictObject({ slug: slugSchema, title: name, content: astDocSchema }))
    .default([]),
  /** The main menu, made only if the site has none. */
  menu: z
    .array(
      z.union([
        z.strictObject({ label: name, page: slugSchema }),
        z.strictObject({ label: name, url: safeUrlSchema }),
      ]),
    )
    .default([]),
})
export type StarterContent = z.output<typeof starterContentSchema>

export interface StarterDefinition {
  /** Raised when the starter gains something new, so it can be offered again. */
  version: number
  languages: readonly { id: string; label: string }[]
  build(language: string): z.input<typeof starterContentSchema>
}
