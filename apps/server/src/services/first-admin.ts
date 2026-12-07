import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import { seedDatabase } from '@funa-cms/db/seed'
import { parseSetting, settingsDefaults } from '@funa-cms/shared'
import { and, eq, lt } from 'drizzle-orm'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'

/**
 * Creating a new site's first admin, for the setup page and the `new-site` command alike. Whoever calls
 * it has already decided the person may: the page by the setup token, the command by being able to run
 * programs on the server.
 */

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

export async function needsSetup(runtime: Pick<Runtime, 'handle'>): Promise<boolean> {
  const { db, schema } = commonQueries(runtime.handle)
  const users = await db.select({ id: schema.users.id }).from(schema.users).limit(1)
  return users.length === 0
}

export const alreadyDone = () =>
  new ApiError(409, 'already_set_up', 'This site has already been set up')

export interface FirstAdmin {
  name: string
  email: string
  password: string
  siteTitle?: string | undefined
}

export async function createFirstAdmin(runtime: Runtime, admin: FirstAdmin) {
  const { config, auth, handle } = runtime
  const { name, email, password, siteTitle } = admin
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
    return { id: user.id, email: user.email, name: user.name }
  } finally {
    await releaseSetup(queries)
  }
}
