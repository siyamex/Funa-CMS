import type { PluginDefinition } from '@funa-cms/core-sdk'
import { commonQueries, type DatabaseHandle } from '@funa-cms/db'
import { type Engine, type EngineName, startEngine } from '@funa-cms/db/testing'
import type { Role } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { createApp } from '../src/app'
import { withClientIp } from '../src/client-ip'
import { parseConfig, type ServerConfig } from '../src/config'
import { type PluginUploadStore, withUploadedPlugins } from '../src/plugin-uploads/store'
import {
  type CacheServices,
  createRuntime,
  createRuntimeHolder,
  type MediaServices,
  type Runtime,
} from '../src/runtime'
import type { SiteRenderer } from '../src/site-renderer'

export const SETUP_TOKEN = 'test-setup-token-0123456789'
export const ADMIN = {
  name: 'Ada',
  email: 'ada@example.com',
  password: 'correct horse battery',
}

export const testEnv = {
  AUTH_SECRET: 'test-secret-test-secret-test-secret-1234',
  BASE_URL: 'http://localhost:3000',
  TRUSTED_ORIGINS: 'http://admin.test',
  SETUP_TOKEN,
}

let nextIp = 1
/** A new address per call, so tests don't share a rate limit bucket unless they mean to. */
export const freshIp = () => {
  nextIp += 1
  return `10.0.${Math.floor(nextIp / 250)}.${nextIp % 250}`
}

export interface TestServer {
  engine: Engine
  handle: DatabaseHandle
  runtime: Runtime
  config: ServerConfig
  app: ReturnType<typeof createApp>
  /** Sends a request through the app as if it came from `ip`. */
  request(path: string, init?: RequestInit, ip?: string): Promise<Response>
  postJson(path: string, body: unknown, init?: RequestInit, ip?: string): Promise<Response>
  /** The runtime requests are served by now: for a reloadable server, the newest one. */
  currentRuntime(): Promise<Runtime>
  /** Runs setup, creating the super admin. */
  setUp(): Promise<void>
  signIn(email: string, password: string): Promise<string>
  /** Creates an account with the given role, signs in, and returns the session cookie. */
  userWithRole(role: Role): Promise<{ id: string; cookie: string }>
  stop(): Promise<void>
}

export async function startTestServer(
  name: EngineName,
  env: Record<string, string> = {},
  options: {
    media?: MediaServices
    cache?: CacheServices
    installedPlugins?: readonly PluginDefinition[]
    /** Uploaded plugins, loaded with the installed ones each time the runtime is built. */
    pluginUploads?: PluginUploadStore
    /** Stands in for the website, which renders every address that isn't the API's. */
    site?: SiteRenderer
    /**
     * Rebuilds the runtime when the active plugins change, as the real server does, so a test can
     * switch plugins through the API. `runtime` is then the first one built.
     */
    reloadable?: boolean
  } = {},
): Promise<TestServer> {
  const engine = await startEngine(name)
  const { handle } = engine
  const config = parseConfig({ ...testEnv, ...env })
  const build = async (requestReload?: () => void) => {
    const plugins = await withUploadedPlugins(
      options.installedPlugins ?? [],
      options.pluginUploads ?? null,
    )
    return createRuntime({
      handle,
      config,
      quiet: true,
      ...(options.media ? { media: options.media } : {}),
      ...(options.cache ? { cache: options.cache } : {}),
      installedPlugins: plugins.installedPlugins,
      ...(options.pluginUploads
        ? { pluginUploads: options.pluginUploads, uploadProblems: plugins.problems }
        : {}),
      ...(requestReload ? { requestReload } : {}),
    })
  }
  // Checked on every request, so a change to the active plugins is seen at once.
  const holder = options.reloadable ? createRuntimeHolder(build, { checkIntervalMs: 0 }) : null
  const runtime = holder ? await holder() : await build()
  const app = createApp({
    config,
    getRuntime: holder ?? (async () => runtime),
    site: options.site ?? null,
  })

  // Browsers name the page a write comes from, and Better-Auth refuses a signed-in write that doesn't.
  // Tests that send their own origin, or none on purpose with `origin: ''`, keep theirs.
  const request: TestServer['request'] = async (path, init, ip = freshIp()) => {
    const outgoing = new Request(`http://localhost:3000${path}`, init)
    if (outgoing.method !== 'GET' && outgoing.method !== 'HEAD') {
      const origin = outgoing.headers.get('origin')
      if (origin === null) outgoing.headers.set('origin', new URL(config.baseUrl).origin)
      else if (origin === '') outgoing.headers.delete('origin')
    }
    return app.fetch(withClientIp(outgoing, ip))
  }

  const postJson: TestServer['postJson'] = (path, body, init = {}, ip) =>
    request(
      path,
      {
        ...init,
        method: 'POST',
        headers: { 'content-type': 'application/json', ...init.headers },
        body: JSON.stringify(body),
      },
      ip,
    )

  const signIn: TestServer['signIn'] = async (email, password) => {
    const response = await postJson('/api/auth/sign-in/email', { email, password })
    if (!response.ok) throw new Error(`Sign-in failed: ${response.status}`)
    return response.headers.get('set-cookie')?.split(';')[0] ?? ''
  }

  let users = 0
  return {
    engine,
    handle,
    runtime,
    config,
    app,
    request,
    postJson,
    signIn,
    currentRuntime: holder ?? (async () => runtime),
    async setUp() {
      const response = await postJson('/api/setup', { token: SETUP_TOKEN, ...ADMIN })
      if (response.status !== 201) {
        throw new Error(`Setup failed: ${response.status} ${await response.text()}`)
      }
    },
    async userWithRole(role) {
      users += 1
      const email = `${role}-${users}@example.com`
      const password = 'a long test password'
      const { user } = await runtime.auth.api.createUser({
        // Confirmed, as an account an admin adds through /api/users is.
        body: { name: role, email, password, role: role as never, data: { emailVerified: true } },
      })
      return { id: user.id, cookie: await signIn(email, password) }
    },
    stop: () => engine.stop(),
  }
}

export const roleOf = async (handle: DatabaseHandle, email: string) => {
  const { db, schema } = commonQueries(handle)
  const [row] = await db
    .select({ role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.email, email))
  return row?.role
}
