import { definePlugin, SDK_API_VERSION } from '@funa-cms/core-sdk'
import { chosenProviders, SOCIAL_SLUG, socialSignInOptionsSchema } from './options'

/**
 * The social sign-in plugin's server half. It asks the site to offer each service turned on in its
 * settings. The site offers one once that service's keys are in the server's environment, so a secret
 * never sits in the database, and new accounts follow the site's own rule on sign-ups.
 */
export const socialSignInPlugin = definePlugin({
  slug: SOCIAL_SLUG,
  name: 'Social sign-in',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  options: socialSignInOptionsSchema,
  setup({ auth, options }) {
    for (const provider of chosenProviders(options)) auth.enableSocialSignIn(provider)
  },
})

export default socialSignInPlugin
