import { Hono } from 'hono'
import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../auth'
import { ApiError } from '../errors'
import type { AppEnv } from '../middleware'
import { alreadyDone, createFirstAdmin, needsSetup } from '../services/first-admin'
import { validate } from '../validation'

const setupSchema = z.strictObject({
  token: z.string().min(1).max(512),
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  siteTitle: z.string().trim().min(1).max(200).optional(),
})

/** Compares digests, so the time taken reveals nothing about how much of the token was right. */
async function tokensMatch(given: string, expected: string): Promise<boolean> {
  const digest = (value: string) =>
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then((d) => new Uint8Array(d))
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return difference === 0
}

export const setupRoutes = new Hono<AppEnv>()
  .get('/', async (c) => c.json({ needsSetup: await needsSetup(c.get('runtime')) }))
  .post('/', validate('json', setupSchema), async (c) => {
    const runtime = c.get('runtime')
    const { token, ...admin } = c.req.valid('json')

    if (!(await needsSetup(runtime))) throw alreadyDone()
    if (!runtime.config.setupToken) {
      throw new ApiError(503, 'setup_disabled', 'Set SETUP_TOKEN on the server to enable setup')
    }
    if (!(await tokensMatch(token, runtime.config.setupToken))) {
      throw new ApiError(403, 'invalid_setup_token', 'The setup token is not correct')
    }
    return c.json({ user: await createFirstAdmin(runtime, admin) }, 201)
  })
