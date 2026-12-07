import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { councilPreset } from '@funa-cms/preset-council/server'
import { newsPreset } from '@funa-cms/preset-news/server'
import { ProvisionError, provisionSite } from '../src/services/provision'
import { startTestServer, type TestServer } from './helpers'

const installedPlugins = [councilPreset, newsPreset]
const ADMIN = { name: 'First', email: 'first@example.com', password: 'a-long-enough-password' }

describe.each(engineNames)('%s: setting up a new site with a preset', (name) => {
  let server: TestServer

  const provision = async (options: Partial<Parameters<typeof provisionSite>[0]> = {}) => {
    const { handle, config } = await server.currentRuntime()
    return provisionSite({
      handle,
      config,
      installedPlugins,
      preset: 'council',
      language: 'dv',
      admin: ADMIN,
      quiet: true,
      ...options,
    })
  }
  const settings = async () => {
    const { handle } = await server.currentRuntime()
    const { db, schema } = commonQueries(handle)
    const rows = await db.select().from(schema.settings)
    return Object.fromEntries(rows.map((row) => [row.key, row.value]))
  }

  beforeAll(async () => {
    server = await startTestServer(name, {}, { installedPlugins, reloadable: true })
  }, 60_000)
  afterAll(() => server.stop())

  test('writes nothing when what’s asked for can’t be done', async () => {
    for (const bad of [
      { preset: 'nothing' },
      { language: 'fr' },
      { admin: undefined },
      { admin: { ...ADMIN, email: 'not-an-address' } },
      { admin: { ...ADMIN, password: 'short' } },
      { timezone: 'Mars/Olympus' },
    ]) {
      await expect(provision(bad)).rejects.toBeInstanceOf(ProvisionError)
    }
    const response = await server.request('/api/setup')
    expect(await response.json()).toEqual({ needsSetup: true })
  })

  test('makes the admin, switches the preset on and applies it in the language', async () => {
    const report = await provision({ title: 'Test Council', timezone: 'Indian/Maldives' })
    expect(report.adminCreated).toEqual({ email: ADMIN.email })
    expect(report.presetSwitchedOn).toBe(true)
    expect(report.starter.created).toEqual(expect.arrayContaining(['language', 'theme', 'menu']))
    await server.signIn(ADMIN.email, ADMIN.password)
    const all = await settings()
    expect(all['site.general']).toMatchObject({
      title: 'Test Council',
      locale: 'dv',
      direction: 'rtl',
      timezone: 'Indian/Maldives',
    })
    expect(all['theme.active']).toMatchObject({ slug: 'dhivehi' })
  }, 60_000)

  test('adds nothing on a second run, and needs no admin for it', async () => {
    const before = await settings()
    const report = await provision({
      admin: undefined,
      title: 'Another title',
      timezone: 'UTC',
    })
    expect(report.adminCreated).toBeNull()
    expect(report.presetSwitchedOn).toBe(false)
    expect(report.starter.created).toEqual([])
    expect(await settings()).toEqual(before)
  }, 60_000)

  test('can add a second preset without disturbing the first', async () => {
    const report = await provision({ preset: 'news', language: 'en', admin: undefined })
    expect(report.presetSwitchedOn).toBe(true)
    // The council came first, so its language, theme and menu stay.
    expect(report.starter.kept).toEqual(expect.arrayContaining(['language', 'menu']))
    expect((await settings())['site.general']).toMatchObject({ locale: 'dv' })
  }, 60_000)
})

describe('libsql: the new-site command', () => {
  let sites = ''
  const cli = fileURLToPath(new URL('../src/cli/new-site.ts', import.meta.url))

  const run = async (args: string[], env: Record<string, string> = {}) => {
    const child = Bun.spawn([process.execPath, cli, ...args, '--sites-dir', sites], {
      env: { ...process.env, ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, errors, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { out, errors, code }
  }
  const envOf = async (site: string, file: string) =>
    parseEnv(await readFile(join(sites, site, file), 'utf8'))

  beforeAll(async () => {
    sites = await mkdtemp(join(tmpdir(), 'funa-sites-'))
  })
  // Windows keeps a database file busy for a moment after its process ends.
  afterAll(() => rm(sites, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

  test('gives each site its own folder, ports, secret and database', async () => {
    // A DATABASE_URL already in the environment must not be where the new site goes.
    const stray = join(sites, 'stray.db')
    const first = await run(
      ['one', '--preset', 'council', '--language', 'dv', '--email', ADMIN.email],
      { DATABASE_URL: `file:${stray}`, SITE_ADMIN_PASSWORD: '' },
    )
    expect(first.code, first.errors).toBe(0)
    expect(first.out).toMatch(/Password: \S{20,}/)
    expect(await Bun.file(stray).exists()).toBe(false)
    expect(await Bun.file(join(sites, 'one', 'site.db')).exists()).toBe(true)

    const second = await run(['two', '--preset', 'news', '--email', ADMIN.email], {
      SITE_ADMIN_PASSWORD: ADMIN.password,
    })
    expect(second.code, second.errors).toBe(0)
    expect(second.out).not.toContain(ADMIN.password)

    const [one, two] = [await envOf('one', 'server.env'), await envOf('two', 'server.env')]
    expect(one['PORT']).toBe('3101')
    expect(two['PORT']).toBe('3102')
    expect((await envOf('two', 'site.env'))['PORT']).toBe('4402')
    expect((await envOf('two', 'site.env'))['API_URL']).toBe('http://127.0.0.1:3102')
    expect(one['AUTH_SECRET']).not.toBe(two['AUTH_SECRET'])
    expect(one['DATABASE_URL']).not.toBe(two['DATABASE_URL'])
  }, 90_000)

  test('leaves an existing site’s settings file as it is', async () => {
    const before = await readFile(join(sites, 'one', 'server.env'), 'utf8')
    const again = await run(['one', '--preset', 'council', '--language', 'dv', '--port', '4000'])
    expect(again.code, again.errors).toBe(0)
    expect(again.out).toContain('0 added')
    expect(again.out).toContain('ignored')
    expect(await readFile(join(sites, 'one', 'server.env'), 'utf8')).toBe(before)
  }, 60_000)

  test('refuses a name that would leave the sites folder', async () => {
    const result = await run(['../escape', '--preset', 'news', '--email', ADMIN.email])
    expect(result.code).toBe(1)
    expect(result.errors).toContain('can’t be a site name')
  })
})
