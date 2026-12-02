/** Password rules, shared so the admin's forms check what the server enforces. */
export const MIN_PASSWORD_LENGTH = 10
export const MAX_PASSWORD_LENGTH = 128

/**
 * The services people can sign in with, beside an email and password. Each needs an app registered
 * with the service, whose client ID and secret the server reads from its environment, never from the
 * database, as `<NAME>_CLIENT_ID` and `<NAME>_CLIENT_SECRET`.
 */
export const socialProviders = ['google', 'github', 'microsoft', 'facebook', 'discord'] as const
export type SocialProvider = (typeof socialProviders)[number]
export const isSocialProvider = (value: unknown): value is SocialProvider =>
  typeof value === 'string' && (socialProviders as readonly string[]).includes(value)

export const socialProviderInfo: Record<
  SocialProvider,
  { name: string; env: string; console: string }
> = {
  google: {
    name: 'Google',
    env: 'GOOGLE',
    console: 'https://console.cloud.google.com/apis/credentials',
  },
  github: { name: 'GitHub', env: 'GITHUB', console: 'https://github.com/settings/developers' },
  microsoft: {
    name: 'Microsoft',
    env: 'MICROSOFT',
    console: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
  },
  facebook: { name: 'Facebook', env: 'FACEBOOK', console: 'https://developers.facebook.com/apps/' },
  discord: {
    name: 'Discord',
    env: 'DISCORD',
    console: 'https://discord.com/developers/applications',
  },
}
