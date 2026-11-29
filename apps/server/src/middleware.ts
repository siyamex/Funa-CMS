import { type Actor, type Capability, can, roleSchema } from '@funa-cms/shared'
import { createMiddleware } from 'hono/factory'
import type { RequestIdVariables } from 'hono/request-id'
import type { Auth } from './auth'
import { ApiError } from './errors'
import type { Runtime } from './runtime'

type SessionData = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>

export interface AppEnv {
  Variables: RequestIdVariables & {
    runtime: Runtime
    /** The signed-in user's identity and role. Null for anonymous visitors. */
    actor: Actor | null
    user: SessionData['user'] | null
  }
}

/** The app is created before the runtime exists, because Workers can't do setup at global scope. */
export const useRuntime = (getRuntime: () => Promise<Runtime>) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set('runtime', await getRuntime())
    await next()
  })

export const resolveActor = createMiddleware<AppEnv>(async (c, next) => {
  c.set('actor', null)
  c.set('user', null)

  // Most public requests carry no credentials, so skip the database for them.
  if (c.req.header('cookie')) {
    const { auth } = c.get('runtime')
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    const role = roleSchema.safeParse(session?.user.role)
    // An unknown role grants nothing. That covers a value edited by hand in the database.
    if (session && role.success && !session.user.banned) {
      c.set('actor', { id: session.user.id, role: role.data })
      c.set('user', session.user)
    }
  }
  await next()
})

const notSignedIn = () => new ApiError(401, 'unauthenticated', 'You need to sign in')

export const requireActor = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('actor')) throw notSignedIn()
  await next()
})

export const requireCapability = (capability: Capability) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const actor = c.get('actor')
    if (!actor) throw notSignedIn()
    if (!can(actor.role, capability)) {
      throw new ApiError(403, 'forbidden', 'You do not have permission to do this')
    }
    await next()
  })

/** For routes behind `requireActor` or `requireCapability`, where a null actor is a programming error. */
export function currentActor(c: { get(key: 'actor'): Actor | null }): Actor {
  const actor = c.get('actor')
  if (!actor) throw notSignedIn()
  return actor
}
