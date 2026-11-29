/**
 * Imports a WXR export into the database named by DATABASE_URL:
 *
 *   bun run import:wxr <export.xml> [--author <email>] [--role <role>] [--pingbacks]
 *                                         [--uploads <folder>] [--no-media] [--report <file.json>]
 *
 * Run it from apps/server, which reads the repo's .env like the server does. It's safe to run again
 * with the same export, or a newer one from the same site: only what isn't here yet comes in.
 */
import { lookup } from 'node:dns/promises'
import { stat, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { connect } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { DEFAULT_DATABASE_URL, prepareLocalUrl } from '@funa-cms/db/local-url'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { type Role, roleSchema } from '@funa-cms/shared'
import { WxrError } from '@funa-cms/wxr-import'
import { and, asc, eq } from 'drizzle-orm'
import { ConfigError, parseConfig } from '../config'
import { createMediaDownloader } from '../import/media-download'
import { createUploadsFolderFetcher } from '../import/uploads-folder'
import { type ImportReport, type ImportTally, importWxr, WxrImportError } from '../import/wxr'
import { bunMediaServices } from '../platform/bun-services'
import { installedPlugins } from '../plugins'
import { createRuntime } from '../runtime'

const USAGE = `Usage: bun run import:wxr <export.xml> [options]

  --author <email>   Credit posts to this person when their author isn't in the export.
                     The oldest super admin by default.
  --role <role>      The role for people the export brings in: author (the default),
                     editor, contributor or subscriber.
  --pingbacks        Bring in pingbacks and trackbacks as comments too.
  --uploads <folder> Read files from a copy of the old site's wp-content/uploads folder,
                     downloading only those it doesn't have.
  --no-media         Leave files out. Run again without it to bring them in later.
  --report <file>    Save the full report, with every note, as JSON.`

/** How many notes to print. The rest are in the saved report. */
const PRINTED_NOTES = 100
const PROGRESS_EVERY_MS = 2000

class UsageError extends Error {}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function readOptions() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      author: { type: 'string' },
      role: { type: 'string' },
      pingbacks: { type: 'boolean', default: false },
      report: { type: 'string' },
      uploads: { type: 'string' },
      'no-media': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    process.exit(0)
  }
  const [file, ...extra] = positionals
  if (!file || extra.length > 0) throw new UsageError(USAGE)
  let role: Exclude<Role, 'super_admin'> = 'author'
  if (values.role !== undefined) {
    const parsed = roleSchema.safeParse(values.role)
    if (!parsed.success || parsed.data === 'super_admin') {
      throw new UsageError(
        `--role must be editor, author, contributor or subscriber, not "${values.role}".`,
      )
    }
    role = parsed.data
  }
  return {
    file,
    author: values.author?.trim().toLowerCase(),
    role,
    pingbacks: values.pingbacks,
    reportFile: values.report,
    uploads: values.uploads,
    media: !values['no-media'],
  }
}

const describe = (name: string, counts: ImportTally) => {
  const parts = [`${counts.imported} imported`]
  if (counts.existing > 0) parts.push(`${counts.existing} already here`)
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`)
  return `  ${name.padEnd(10)} ${parts.join(', ')}`
}

function printReport(report: ImportReport, reportFile: string | undefined): void {
  console.log(`\nImported from ${report.source.replace(/^wxr:/, '')}\n`)
  console.log(describe('People', report.users))
  console.log(describe('Terms', report.terms))
  console.log(describe('Posts', report.posts))
  console.log(describe('Comments', report.comments))
  console.log(describe('Menus', report.menus))
  console.log(describe('Files', report.media))
  if (report.settings.length > 0) {
    console.log(`\nSite settings taken from the export: ${report.settings.join(', ')}`)
  }
  const skipped = Object.entries(report.skipped)
  if (skipped.length > 0) {
    console.log('\nLeft out:')
    for (const [reason, count] of skipped) console.log(`  ${String(count).padStart(6)}  ${reason}`)
  }
  const total = report.notes.length + report.moreNotes
  if (total === 0) return
  console.log(`\nNotes (${total}):`)
  for (const note of report.notes.slice(0, PRINTED_NOTES)) {
    const subject = note.subject ? `${note.subject}: ` : ''
    const link = note.link ? ` (${note.link})` : ''
    console.log(`  - ${subject}${note.message}${link}`)
  }
  if (total > PRINTED_NOTES) {
    console.log(
      reportFile
        ? `  …and ${total - PRINTED_NOTES} more, in ${reportFile}.`
        : `  …and ${total - PRINTED_NOTES} more. Add --report <file.json> to save them all.`,
    )
  }
}

async function main(): Promise<void> {
  const options = readOptions()
  const env = process.env
  const source = Bun.file(options.file)
  if (!(await source.exists())) throw new UsageError(`There’s no file at ${options.file}.`)
  const uploads = options.uploads
  if (uploads && !(await isFolder(uploads))) {
    throw new UsageError(`There’s no folder at ${uploads}.`)
  }

  const config = parseConfig(env)
  const handle = await connect({
    url: prepareLocalUrl(env['DATABASE_URL'] || DEFAULT_DATABASE_URL),
    authToken: env['DATABASE_AUTH_TOKEN'] || undefined,
  })
  try {
    if (env['AUTO_MIGRATE'] !== 'false') await migrateDatabase(handle)
    const { db, schema } = commonQueries(handle)
    const [author] = options.author
      ? await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.email, options.author))
      : await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(and(eq(schema.users.role, 'super_admin'), eq(schema.users.banned, false)))
          .orderBy(asc(schema.users.createdAt))
          .limit(1)
    if (!author) {
      throw new UsageError(
        options.author
          ? `Nobody here has the email ${options.author}.`
          : 'There’s no admin account yet. Finish setting up the site in the admin, then import.',
      )
    }

    // Plugins can add post types and taxonomies, so the import sees the same ones the site does.
    const media = options.media ? await bunMediaServices(env) : undefined
    const runtime = await createRuntime({
      handle,
      config,
      installedPlugins,
      quiet: true,
      ...(media ? { media } : {}),
    })
    const maxBytes = config.media.maxUploadBytes
    let lastPrinted = Date.now()
    console.log(`Importing ${options.file} into ${handle.driver}…`)
    const report = await importWxr(runtime, () => Bun.file(options.file).stream(), {
      fallbackAuthorId: author.id,
      role: options.role,
      includePingbacks: options.pingbacks,
      includeMedia: options.media,
      mediaFetcher(ownHosts) {
        const download = createMediaDownloader({
          maxBytes,
          ownHosts,
          // A name that leads to a private address is refused like the address itself.
          lookup: async (hostname) =>
            (await lookup(hostname, { all: true })).map((entry) => entry.address),
        })
        return uploads
          ? createUploadsFolderFetcher(uploads, { maxBytes, fallback: download })
          : download
      },
      onProgress(progress) {
        if (Date.now() - lastPrinted < PROGRESS_EVERY_MS) return
        lastPrinted = Date.now()
        const { posts, comments, media: files } = progress
        console.log(
          `  …${files.imported + files.existing} files, ${posts.imported + posts.existing} posts and ${comments.imported + comments.existing} comments so far`,
        )
      },
    })
    await runtime.plugins.dispose()
    if (options.reportFile) {
      await writeFile(options.reportFile, `${JSON.stringify(report, null, 2)}\n`)
    }
    printReport(report, options.reportFile)
  } finally {
    await handle.close()
  }
}

main().catch((error: unknown) => {
  const known =
    error instanceof UsageError ||
    error instanceof ConfigError ||
    error instanceof WxrError ||
    error instanceof WxrImportError
  console.error(known ? (error as Error).message : error)
  if (!known)
    console.error(
      '\nWhatever was imported before this stays. Running it again picks up where it stopped.',
    )
  process.exit(1)
})
