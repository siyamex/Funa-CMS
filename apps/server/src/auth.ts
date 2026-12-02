import type { DatabaseHandle } from '@funa-cms/db'
import {
  DEFAULT_ROLE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  newId,
  roles,
  type SocialProvider,
} from '@funa-cms/shared'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { createAccessControl } from 'better-auth/plugins/access'
import { admin } from 'better-auth/plugins/admin'
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access'
import {
  ACCOUNT_LINK_SECONDS,
  confirmationLink,
  markConfirmed,
  passwordLink,
  sendConfirmationLink,
  sendPasswordLink,
} from './account-mail'
import { cacheTags, invalidate } from './cache/tags'
import { CLIENT_IP_HEADER } from './client-ip'
import { hasCredentials, type ServerConfig } from './config'

export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH }

/**
 * Better-Auth's own user administration, switched off over HTTP. It can't enforce this site's rules,
 * such as keeping at least one super admin and giving a deleted user's posts to someone else, so
 * `/api/users` does all of it instead. Server code can still call these through `auth.api`.
 */
const DISABLED_ADMIN_PATHS = [
  'set-role',
  'get-user',
  'create-user',
  'update-user',
  'list-users',
  'list-user-sessions',
  'unban-user',
  'ban-user',
  'impersonate-user',
  'stop-impersonating',
  'revoke-user-session',
  'revoke-user-sessions',
  'remove-user',
  'set-user-password',
  'has-permission',
].map((name) => `/admin/${name}`)

const accessControl = createAccessControl({ ...defaultStatements })

// Better-Auth's admin endpoints manage users and sessions. Only super admins may use them. Everything
// about content is decided by the capabilities in `@funa-cms/shared`.
const authRoles = Object.fromEntries(
  roles.map((role) => [
    role,
    role === 'super_admin' ? adminAc : accessControl.newRole({ user: [], session: [] }),
  ]),
)

export interface AuthOptions {
  handle: DatabaseHandle
  config: ServerConfig
  /** The services plugins asked to offer. Each is offered once its app's keys are on the server. */
  socialSignIn?: readonly SocialProvider[]
  /** Silences Better-Auth's own logging, for tests. */
  quiet?: boolean
}

/**
 * Whether people who sign up themselves must confirm their address first. Only when sign-ups are open
 * and the server can send the link; without email, nobody could ever confirm.
 */
export const confirmsEmail = (config: ServerConfig) => config.allowRegistration && !!config.mail

/** The services that can actually be offered: asked for by a plugin, with keys on the server. */
export const offeredSocialSignIn = (
  config: ServerConfig,
  asked: readonly SocialProvider[],
): SocialProvider[] => asked.filter((provider) => hasCredentials(config.social[provider]))

/**
 * Better-Auth's settings for each service offered. People new to the site get an account only where
 * sign-ups are open, as for email; anyone else signs in to the account they have, matched by an address
 * the service says it has confirmed.
 */
function socialProvidersFor(config: ServerConfig, offered: readonly SocialProvider[]) {
  const providers: Record<string, Record<string, unknown>> = {}
  for (const provider of offered) {
    const credentials = config.social[provider]
    if (!hasCredentials(credentials)) continue
    providers[provider] = {
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      disableSignUp: !config.allowRegistration,
      ...(provider === 'microsoft' ? { tenantId: credentials.tenantId ?? 'common' } : {}),
    }
  }
  return providers
}

export function createAuth({ handle, config, socialSignIn = [], quiet = false }: AuthOptions) {
  const offered = offeredSocialSignIn(config, socialSignIn)
  const canEmail = !!config.mail
  const confirming = confirmsEmail(config)
  if (config.allowRegistration && !canEmail && !quiet) {
    console.warn(
      '[auth] Sign-ups are open, but no email is set up (MAIL_PROVIDER), so new accounts can’t be ' +
        'asked to confirm their address.',
    )
  }
  return betterAuth({
    secret: config.authSecret,
    baseURL: config.baseUrl,
    // A return from a sign-in service that can't be matched to the sign-in it began from, such as one
    // finished in another browser or after the attempt expired, comes back to the sign-in page to say
    // so, rather than to Better-Auth's bare error page.
    onAPIError: { errorURL: `${config.baseUrl}/admin/sign-in?via=service` },
    basePath: '/api/auth',
    trustedOrigins: config.trustedOrigins,
    telemetry: { enabled: false },
    disabledPaths: DISABLED_ADMIN_PATHS,
    logger: { disabled: quiet },
    databaseHooks: {
      user: {
        // People rename themselves through Better-Auth's own endpoints, which skip `/api/users`.
        // Author pages show the name and picture, so their cached copies must go.
        update: {
          after: async (user) => {
            await invalidate(handle, [cacheTags.user(user.id), cacheTags.postLists])
          },
        },
      },
    },
    database: drizzleAdapter(handle.db, {
      provider: handle.dialect === 'postgres' ? 'pg' : 'sqlite',
      schema: handle.schema,
      usePlural: true,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      disableSignUp: !config.allowRegistration,
      requireEmailVerification: confirming,
      // A link to choose a password: after forgetting one, or as an invitation. Without email there's
      // no way to send it, and the endpoint says so.
      ...(canEmail
        ? {
            sendResetPassword: ({ user, token }) =>
              sendPasswordLink(config, handle, user, passwordLink(config, token)),
          }
        : {}),
      resetPasswordTokenExpiresIn: ACCOUNT_LINK_SECONDS,
      // Whoever had the old password, or a stolen session, is signed out.
      revokeSessionsOnPasswordReset: true,
      // The link came to their inbox, so the address is theirs.
      onPasswordReset: async ({ user }) => markConfirmed(handle, user.id),
    },
    socialProviders: socialProvidersFor(config, offered),
    account: {
      // Signing in with a service joins the account with the same address, but only when the service
      // says it has confirmed that address: otherwise anyone could claim someone else's account.
      // Connecting one from your own profile may use another address, as you've proved both.
      accountLinking: { enabled: true, trustedProviders: [], allowDifferentEmails: true },
    },
    emailVerification: {
      ...(canEmail
        ? {
            sendVerificationEmail: ({ user, token }) =>
              sendConfirmationLink(config, handle, user, confirmationLink(config, token)),
          }
        : {}),
      sendOnSignUp: confirming,
      // Someone who lost the first link gets another by trying to sign in.
      sendOnSignIn: confirming,
      autoSignInAfterVerification: false,
      expiresIn: ACCOUNT_LINK_SECONDS,
    },
    plugins: [
      admin({
        ac: accessControl,
        roles: authRoles,
        defaultRole: DEFAULT_ROLE,
        adminRoles: ['super_admin'],
      }),
    ],
    advanced: {
      // Better-Auth skips its origin and callback address checks under test runners. Set here, they
      // run everywhere, so the tests hold the site to what it does in production.
      disableOriginCheck: false,
      database: { generateId: () => newId() },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    rateLimit: {
      enabled: true,
      // In memory, each Worker isolate or server replica would keep its own count.
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-in/social': { window: 60, max: 10 },
        '/sign-up/email': { window: 3600, max: 10 },
        // Each sends an email, so a few an hour from one address is plenty.
        '/request-password-reset': { window: 3600, max: 5 },
        '/send-verification-email': { window: 3600, max: 5 },
        '/reset-password': { window: 900, max: 10 },
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>
