import type { DatabaseHandle } from '@funa-cms/db'
import {
  DEFAULT_ROLE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  newId,
  roles,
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
import type { ServerConfig } from './config'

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
  /** Silences Better-Auth's own logging, for tests. */
  quiet?: boolean
}

/**
 * Whether people who sign up themselves must confirm their address first. Only when sign-ups are open
 * and the server can send the link; without email, nobody could ever confirm.
 */
export const confirmsEmail = (config: ServerConfig) => config.allowRegistration && !!config.mail

export function createAuth({ handle, config, quiet = false }: AuthOptions) {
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
