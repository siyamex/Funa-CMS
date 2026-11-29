import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import type { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import type { Miniflare } from 'miniflare'
import { createD1Database } from '../src/adapters/d1'
import { createLibsqlDatabase } from '../src/adapters/libsql'
import { createPostgresDatabase } from '../src/adapters/postgres'
import type { DatabaseHandle } from '../src/adapters/types'
import { migrateDatabase } from '../src/migrate'

export interface Engine {
  handle: DatabaseHandle
  stop(): Promise<void>
}

export const engineNames = ['libsql', 'd1', 'postgres'] as const
export type EngineName = (typeof engineNames)[number]

/**
 * Windows keeps the file locked until the native handle is finalized by the garbage collector,
 * shortly after `close()` returns. Cleanup is retried for that reason. No connection is leaked: after
 * a long suite, such as the server's posts tests, release has been measured at about 4 seconds, so this
 * waits up to 10.
 */
export async function removeDir(dir: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 100) throw error
      Bun.gc(true)
      await Bun.sleep(100)
    }
  }
}

/**
 * Starts a throwaway engine with real behavior: a libSQL file, D1 inside workerd, and real
 * Postgres (PGlite) reached over TCP through the production `postgres` driver.
 */
export async function startEngine(name: EngineName, { migrate = true } = {}): Promise<Engine> {
  const engine = await boot(name)
  if (migrate) await migrateDatabase(engine.handle)
  return engine
}

async function boot(name: EngineName): Promise<Engine> {
  switch (name) {
    case 'libsql': {
      // A path containing a space, because that is how this repo and many Windows homes are laid out.
      const dir = mkdtempSync(join(tmpdir(), 'of db '))
      const handle = await createLibsqlDatabase({ url: `file:${join(dir, 'test.db')}` })
      return {
        handle,
        stop: async () => {
          await handle.close()
          await removeDir(dir)
        },
      }
    }
    case 'd1': {
      const binding = await nextD1Database()
      return {
        handle: createD1Database(binding as unknown as D1Database),
        stop: async () => {},
      }
    }
    case 'postgres': {
      const { pglite, port } = await sharedPostgres()
      await pglite.exec(
        'DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;',
      )
      const handle = createPostgresDatabase({
        url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
        max: 1,
      })
      return { handle, stop: () => handle.close() }
    }
  }
}

const D1_DATABASES_PER_PROCESS = 64

/**
 * One Miniflare for the whole test process, handing out a separate database per engine. Starting and
 * disposing it repeatedly fails intermittently under Bun on Windows, with EBADF from its stdout reader.
 * `test/preload.ts` disposes it once at the end of the run.
 */
let d1Instance: Miniflare | undefined
let d1Used = 0

async function sharedMiniflare(): Promise<Miniflare> {
  // Loaded on demand, like PGlite below, so test runs that don't use them don't pay for them.
  const { Miniflare } = await import('miniflare')
  d1Instance ??= new Miniflare({
    modules: true,
    script: 'export default { fetch: () => new Response("ok") }',
    d1Databases: Object.fromEntries(
      Array.from({ length: D1_DATABASES_PER_PROCESS }, (_, index) => [`DB${index}`, `db-${index}`]),
    ),
    // For the server's media storage and cache tests. Each test uses its own keys.
    r2Buckets: ['MEDIA'],
    kvNamespaces: ['CACHE'],
  })
  return d1Instance
}

/** A KV namespace in the shared Miniflare. Keys persist for the whole run, so use unique ones. */
export async function testKvNamespace() {
  return (await sharedMiniflare()).getKVNamespace('CACHE')
}

/** An R2 bucket in the shared Miniflare. Keys persist for the whole run, so use unique ones. */
export async function testR2Bucket() {
  return (await sharedMiniflare()).getR2Bucket('MEDIA')
}

async function nextD1Database() {
  await sharedMiniflare()
  if (!d1Instance) throw new Error('Miniflare did not start')
  if (d1Used >= D1_DATABASES_PER_PROCESS) {
    throw new Error('Out of test D1 databases. Raise D1_DATABASES_PER_PROCESS.')
  }
  const binding = `DB${d1Used}`
  d1Used += 1
  return d1Instance.getD1Database(binding)
}

/**
 * One PGlite for the whole test process, with its schemas dropped for each new engine. Closing PGlite
 * doesn't give its WASM memory back, so a new instance per test ends in an out-of-memory crash.
 */
let postgresInstance:
  | Promise<{ pglite: PGlite; server: PGLiteSocketServer; port: string }>
  | undefined

function sharedPostgres() {
  postgresInstance ??= (async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket')
    const pglite = await PGlite.create()
    const server = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' })
    await server.start()
    return { pglite, server, port: server.getServerConn().split(':').pop() ?? '' }
  })()
  return postgresInstance
}

/** Releases the shared engines and their temp folders. Runs once, after the last test. */
export async function stopSharedEngines(): Promise<void> {
  await d1Instance?.dispose()
  d1Instance = undefined
  if (postgresInstance) {
    const { pglite, server } = await postgresInstance
    await server.stop()
    await pglite.close()
    postgresInstance = undefined
  }
}
