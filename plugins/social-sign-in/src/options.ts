import { z } from '@funa-cms/core-sdk'
import { type SocialProvider, socialProviders } from '@funa-cms/shared'

/** The slug the plugin is known by, in `plugins.active`. */
export const SOCIAL_SLUG = 'social-sign-in'

const off = z.boolean().default(false)

/**
 * Which services to offer. All start off: each needs an app made at the service first, and its keys
 * on the server, which the settings walk through. A service added in a later version starts off too.
 */
export const socialSignInOptionsSchema = z.object({
  providers: z
    .object({
      google: off,
      github: off,
      microsoft: off,
      facebook: off,
      discord: off,
    } satisfies Record<SocialProvider, typeof off>)
    .default({ google: false, github: false, microsoft: false, facebook: false, discord: false }),
})
export type SocialSignInOptions = z.output<typeof socialSignInOptionsSchema>

export const defaultSocialSignInOptions: SocialSignInOptions = socialSignInOptionsSchema.parse({})

/** The services turned on, in the order the sign-in page lists them. */
export const chosenProviders = (options: SocialSignInOptions): SocialProvider[] =>
  socialProviders.filter((provider) => options.providers[provider])
