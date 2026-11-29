import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import { seedDatabase } from '@funa-cms/db/seed'
import { parseSetting, settingsDefaults } from '@funa-cms/shared'
import { and, eq, lt } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../auth'
import { ApiError } from '../errors'
import type { AppEnv } from '../middleware'
import type { Runtime } from '../runtime'
import { validate } from '../validation'

const setupSchema = z.strictObject({
  token: z.string().min(1).max(512),
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  siteTitle: z.string().trim().min(1).max(200).optional(),
})

const CLAIM_KEY = 'system.setup-claim'
// Long enough for setup to finish, short enough that a crash doesn't lock the site owner out for good.
const CLAIM_TTL_MS = 5 * 60 * 1000

/**
 * A primary key insert is the one atomic check-and-set that works on every engine, including D1, which
 * has no transactions. Whoever inserts the row runs setup, and everyone else gets a conflict.
 */
async function claimSetup({ db, schema }: CommonQueries): Promise<boolean> {
  await db
    .delete(schema.settings)
    .where(
      and(
        eq(schema.settings.key, CLAIM_KEY),
        lt(schema.settings.updatedAt, new Date(Date.now() - CLAIM_TTL_MS)),
      ),
    )
  const claimed = await db
    .insert(schema.settings)
    .values({ key: CLAIM_KEY, value: {}, autoload: false })
    .onConflictDoNothing()
    .returning({ key: schema.settings.key })
  return claimed.length === 1
}

const releaseSetup = async ({ db, schema }: CommonQueries) => {
  await db.delete(schema.settings).where(eq(schema.settings.key, CLAIM_KEY))
}

export async function needsSetup(runtime: Runtime): Promise<boolean> {
  const { db, schema } = commonQueries(runtime.handle)
  const users = await db.select({ id: schema.users.id }).from(schema.users).limit(1)
  return users.length === 0
}

/** Compares digests, so the time taken reveals nothing about how much of the token was right. */
async function tokensMatch(given: string, expected: string): Promise<boolean> {
  const digest = (value: string) =>
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then((d) => new Uint8Array(d))
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return difference === 0
}

const alreadyDone = () => new ApiError(409, 'already_set_up', 'This site has already been set up')

export const setupRoutes = new Hono<AppEnv>()
  .get('/', async (c) => c.json({ needsSetup: await needsSetup(c.get('runtime')) }))
  .post('/', validate('json', setupSchema), async (c) => {
    const runtime = c.get('runtime')
    const { config, auth, handle } = runtime
    const { token, name, email, password, siteTitle } = c.req.valid('json')

    if (!(await needsSetup(runtime))) throw alreadyDone()
    if (!config.setupToken) {
      throw new ApiError(503, 'setup_disabled', 'Set SETUP_TOKEN on the server to enable setup')
    }
    if (!(await tokensMatch(token, config.setupToken))) {
      throw new ApiError(403, 'invalid_setup_token', 'The setup token is not correct')
    }

    const queries = commonQueries(handle)
    if (!(await claimSetup(queries))) {
      throw new ApiError(409, 'setup_in_progress', 'Setup is already running')
    }
    try {
      // Checked again now that the claim is held, in case another request finished in between.
      if (!(await needsSetup(runtime))) throw alreadyDone()
      await seedDatabase(handle)

      const { db, schema } = queries
      await db
        .update(schema.settings)
        .set({
          value: parseSetting('site.general', {
            ...settingsDefaults['site.general'],
            url: config.baseUrl,
            ...(siteTitle ? { title: siteTitle } : {}),
          }),
        })
        .where(eq(schema.settings.key, 'site.general'))

      // With no headers, Better-Auth treats this as a trusted server call, so it needs no session and
      // works while public sign-up is closed.
      const { user } = await auth.api.createUser({
        body: {
          name,
          email,
          password,
          role: 'super_admin' as never,
          data: { emailVerified: true },
        },
      })
      return c.json({ user: { id: user.id, email: user.email, name: user.name } }, 201)
    } finally {
      await releaseSetup(queries)
    }
  })
