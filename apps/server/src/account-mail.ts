import type { DatabaseHandle } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { settingsDefaults, settingsSchemas } from '@funa-cms/shared'
import { and, eq } from 'drizzle-orm'
import type { ServerConfig } from './config'
import { mailer } from './services/mail'

/**
 * The emails people get about their account: a link to choose a password, as an invitation or after
 * forgetting one, and a link to confirm their address after signing up. Each link works once, for a
 * day. Sent through the site's mail provider; a send that fails is logged, and the person can ask again.
 */

/** How long a link to choose a password, or to confirm an address, works for. */
export const ACCOUNT_LINK_SECONDS = 24 * 60 * 60

const base = (config: ServerConfig) => config.baseUrl.replace(/\/+$/, '')

/** Where the admin's page for choosing a password is. */
export const resetPasswordPage = (config: ServerConfig) => `${base(config)}/admin/reset-password`

/**
 * The links in these emails are made here, from the site's own address, never from what the request
 * asked for. Better-Auth would otherwise send people through any return address a request named, and
 * a reset link that hands its token to someone else's site gives them the account.
 */
export const passwordLink = (config: ServerConfig, token: string) =>
  `${resetPasswordPage(config)}?token=${encodeURIComponent(token)}`

export const confirmationLink = (config: ServerConfig, token: string) =>
  `${base(config)}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(
    `${base(config)}/admin/sign-in?notice=confirmed`,
  )}`

async function siteTitle(handle: DatabaseHandle): Promise<string> {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'site.general'))
  const parsed = settingsSchemas['site.general'].safeParse(row?.value)
  return (parsed.success ? parsed.data : settingsDefaults['site.general']).title
}

/** Whether someone has a password yet: people invited, or brought in by an import, don't. */
async function hasPassword(handle: DatabaseHandle, userId: string): Promise<boolean> {
  const { db, schema } = commonQueries(handle)
  const [account] = await db
    .select({ password: schema.accounts.password })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, userId), eq(schema.accounts.providerId, 'credential')))
  return typeof account?.password === 'string' && account.password !== ''
}

interface Person {
  id: string
  name: string
  email: string
}

async function send(config: ServerConfig, to: string, subject: string, text: string) {
  const deliver = mailer(config)
  if (!deliver) return
  const result = await deliver({ to, subject, text })
  if (!result.sent) {
    console.error(`[mail] Couldn't send “${subject}” to ${to}: ${result.error ?? 'unknown error'}`)
  }
}

/** A link to choose a password: an invitation for someone without one, otherwise a reset. */
export async function sendPasswordLink(
  config: ServerConfig,
  handle: DatabaseHandle,
  person: Person,
  url: string,
): Promise<void> {
  const title = await siteTitle(handle)
  const greeting = person.name.trim() ? `Hello ${person.name.trim()},\n\n` : ''
  if (await hasPassword(handle, person.id)) {
    await send(
      config,
      person.email,
      `Reset your password for ${title}`,
      `${greeting}Someone, hopefully you, asked to reset the password for your account on ${title}.\n\n` +
        `Choose a new password here:\n${url}\n\n` +
        'The link works once, for the next 24 hours. Choosing a new password signs you out everywhere ' +
        'else.\n\nIf you didn’t ask for this, ignore this email: your password stays as it is.\n',
    )
    return
  }
  await send(
    config,
    person.email,
    `You’re invited to ${title}`,
    `${greeting}An account on ${title} is ready for you, as ${person.email}.\n\n` +
      `Choose a password to sign in:\n${url}\n\n` +
      'The link works once, for the next 24 hours. If it runs out, use “Forgot your password?” on the ' +
      'sign-in page for a new one.\n',
  )
}

/** A link to confirm the address someone signed up with. */
export async function sendConfirmationLink(
  config: ServerConfig,
  handle: DatabaseHandle,
  person: Person,
  url: string,
): Promise<void> {
  const title = await siteTitle(handle)
  const greeting = person.name.trim() ? `Hello ${person.name.trim()},\n\n` : ''
  await send(
    config,
    person.email,
    `Confirm your email address for ${title}`,
    `${greeting}Thanks for signing up to ${title}. Confirm this is your address to finish:\n${url}\n\n` +
      'The link works once, for the next 24 hours. If you didn’t sign up, ignore this email and the ' +
      'account can’t be used.\n',
  )
}

/** Someone who chose a password through a link has shown the address is theirs. */
export async function markConfirmed(handle: DatabaseHandle, userId: string): Promise<void> {
  const { db, schema } = commonQueries(handle)
  await db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, userId))
}
