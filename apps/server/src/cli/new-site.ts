/**
 * Makes a new site with a preset:
 *
 *   bun run new-site <name> --preset council --language dv --email you@example.com
 *
 * Each site gets its own folder under sites/, holding its settings, database and uploads, so sites
 * share nothing but the code. With --current it sets up the site the environment already describes,
 * such as inside a Docker container. Either way, running it again only adds what's missing.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { parseArgs, parseEnv } from 'node:util'
import { connect } from '@funa-cms/db'
import { DEFAULT_DATABASE_URL, fromRepoRoot, prepareLocalUrl } from '@funa-cms/db/local-url'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { ConfigError, parseConfig } from '../config'
import { installedPlugins } from '../plugins'
import { checkTimezone, ProvisionError, provisionSite } from '../services/provision'

const PRESETS = ['council', 'school', 'news']
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
/** The server's port for the first site made here, and how far the website's is from it. */
const FIRST_PORT = 3101
const SITE_PORT_OFFSET = 1300

const USAGE = `Usage: bun run new-site <name> --preset <preset> --email <email> [options]
       bun run new-site --current --preset <preset> --email <email> [options]

  <name>               A short name for the site, such as male-council. Letters, digits, hyphens.
  --preset <preset>    ${PRESETS.join(', ')}
  --language <code>    en (the default) or dv, for Dhivehi written right to left
  --email <email>      The first admin's address. Not needed once the site has its admin.
  --admin-name <name>  The first admin's name. "Admin" by default.
  --title <title>      The site's title. By default, the name: male-council is “Male Council”.
  --timezone <zone>    Such as Indian/Maldives.
  --url <address>      The public address, such as https://council.example. By default the site
                       answers on this computer only.
  --port <number>      The server's port. The website takes the one ${SITE_PORT_OFFSET} above it.
  --database <url>     A postgres:// or libsql:// address instead of a SQLite file.
  --sites-dir <folder> Where site folders are kept. sites/ by default.
  --current            Set up the site named by the environment instead of making a folder.

The first admin's password is read from SITE_ADMIN_PASSWORD, or made up and shown once.`

class UsageError extends Error {}

function readOptions() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      preset: { type: 'string' },
      language: { type: 'string', default: 'en' },
      email: { type: 'string' },
      'admin-name': { type: 'string', default: 'Admin' },
      title: { type: 'string' },
      timezone: { type: 'string' },
      url: { type: 'string' },
      port: { type: 'string' },
      database: { type: 'string' },
      'sites-dir': { type: 'string', default: 'sites' },
      current: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    process.exit(0)
  }
  const [name, ...extra] = positionals
  if (extra.length > 0 || (values.current ? name !== undefined : name === undefined)) {
    throw new UsageError(USAGE)
  }
  if (name !== undefined && !NAME.test(name)) {
    throw new UsageError(`“${name}” can’t be a site name. Use small letters, digits and hyphens.`)
  }
  if (!values.preset || !PRESETS.includes(values.preset)) {
    throw new UsageError(`--preset must be one of: ${PRESETS.join(', ')}.`)
  }
  if (values.timezone !== undefined) checkTimezone(values.timezone)
  let port: number | undefined
  if (values.port !== undefined) {
    port = Number(values.port)
    if (!Number.isInteger(port) || port < 1024 || port > 65535 - SITE_PORT_OFFSET) {
      throw new UsageError(`--port must be a number from 1024 to ${65535 - SITE_PORT_OFFSET}.`)
    }
  }
  if (values.url !== undefined && !/^https?:\/\/[^/\s]+\/?$/.test(values.url)) {
    throw new UsageError('--url must be an address such as https://council.example, with no path.')
  }
  return { ...values, preset: values.preset, name, port }
}

type Options = ReturnType<typeof readOptions>
type Env = Record<string, string | undefined>

const titleFrom = (name: string) =>
  name
    .split('-')
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ')

const readEnvFile = async (path: string): Promise<Env> => parseEnv(await readFile(path, 'utf8'))

/** A path as the settings files write it: from the repo root when it's inside, so the repo can move. */
function written(path: string): string {
  const inside = relative(fromRepoRoot('.'), path)
  const portable = inside && !inside.startsWith('..') && inside !== path
  return (portable ? `./${inside}` : path).split(sep).join('/')
}

async function nextPort(sitesDir: string): Promise<number> {
  const taken = new Set<number>()
  for (const entry of await readdir(sitesDir, { withFileTypes: true })) {
    const file = join(sitesDir, entry.name, 'server.env')
    if (entry.isDirectory() && existsSync(file)) {
      taken.add(Number((await readEnvFile(file))['PORT']))
    }
  }
  let port = FIRST_PORT
  while (taken.has(port)) port += 1
  return port
}

interface Folder {
  folder: string
  env: Env
  created: boolean
}

/**
 * The site's folder and settings, made the first time. An existing server.env is never rewritten: it
 * holds the secret that signs this site's sessions, and whatever the owner has since changed.
 */
async function siteFolder(options: Options & { name: string }): Promise<Folder> {
  const sitesDir = fromRepoRoot(options['sites-dir'])
  const folder = join(sitesDir, options.name)
  const serverFile = join(folder, 'server.env')
  if (existsSync(serverFile)) {
    return { folder, env: await readEnvFile(serverFile), created: false }
  }
  await mkdir(folder, { recursive: true })
  const port = options.port ?? (await nextPort(sitesDir))
  const sitePort = port + SITE_PORT_OFFSET
  const url = options.url?.replace(/\/$/, '') ?? `http://localhost:${port}`
  const database = options.database ?? `file:${written(join(folder, 'site.db'))}`
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(36))).toString('base64url')
  const server = `# ${options.name}: the API server and admin. Keep this file private and back it up.
BASE_URL=${url}
AUTH_SECRET=${secret}
DATABASE_URL=${database}
MEDIA_DIR=${written(join(folder, 'media'))}
PLUGIN_DIR=${written(join(folder, 'plugins'))}
HOST=127.0.0.1
PORT=${port}
SITE_URL=http://127.0.0.1:${sitePort}
# Behind a reverse proxy, set this to x-forwarded-for.
TRUST_PROXY_HEADER=
# Email, for invitations, password resets and form notices. See .env.example.
MAIL_PROVIDER=none
MAIL_API_KEY=
MAIL_FROM=
`
  const site = `# ${options.name}: the public website.
HOST=127.0.0.1
PORT=${sitePort}
API_URL=http://127.0.0.1:${port}
ASTRO_TELEMETRY_DISABLED=1
`
  await writeFile(join(folder, 'site.env'), site, { mode: 0o600 })
  // Written last: its presence means the folder is complete.
  await writeFile(serverFile, server, { mode: 0o600, flag: 'wx' })
  return { folder, env: parseEnv(server), created: true }
}

async function main(): Promise<void> {
  const options = readOptions()
  const { name } = options
  const made = name === undefined ? null : await siteFolder({ ...options, name })
  // A site folder is described by its own file alone, so that nothing from the shell or the repo's
  // .env, such as another site's DATABASE_URL, can point this at the wrong database.
  const env: Env = made ? made.env : process.env
  const config = parseConfig(env)
  if (made && !made.created && (options.url || options.port || options.database)) {
    console.log('This site already exists, so --url, --port and --database were ignored.')
  }

  const given = process.env['SITE_ADMIN_PASSWORD'] || undefined
  const password =
    given ?? Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64url')

  const handle = await connect({
    url: prepareLocalUrl(env['DATABASE_URL'] || DEFAULT_DATABASE_URL),
    authToken: env['DATABASE_AUTH_TOKEN'] || undefined,
  })
  try {
    if (env['AUTO_MIGRATE'] !== 'false') await migrateDatabase(handle)
    const report = await provisionSite({
      handle,
      config,
      installedPlugins,
      preset: options.preset,
      language: options.language,
      admin: options.email
        ? { name: options['admin-name'], email: options.email, password }
        : undefined,
      title: options.title ?? (name === undefined ? undefined : titleFrom(name)),
      timezone: options.timezone,
      quiet: true,
    })

    const { created, kept } = report.starter
    console.log(`\n${name ?? 'This site'}: the ${options.preset} preset is on.`)
    console.log(`  Starter: ${created.length} added, ${kept.length} already there and left alone.`)
    if (report.adminCreated) {
      console.log(`\n  Sign in at ${config.baseUrl}/admin/`)
      console.log(`  Email:    ${report.adminCreated.email}`)
      console.log(
        given
          ? '  Password: the one in SITE_ADMIN_PASSWORD'
          : `  Password: ${password}\n  This is shown once. Change it under your profile.`,
      )
    }
    if (made) {
      const where = written(made.folder)
      console.log(`
Start it from the repository's folder, in two terminals:

  bun --env-file=${where}/site.env apps/site/dist/server/entry.mjs
  bun --env-file=${where}/server.env apps/server/src/platform/bun.ts`)
    }
  } finally {
    await handle.close()
  }
}

main().catch((error: unknown) => {
  const known =
    error instanceof UsageError || error instanceof ProvisionError || error instanceof ConfigError
  // parseArgs reports a mistyped option with a TypeError carrying a code.
  const mistyped = error instanceof TypeError && 'code' in error
  console.error(known || mistyped ? (error as Error).message : error)
  process.exit(1)
})
