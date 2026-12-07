/**
 * Checks every page, post, header, footer, template and saved section in the database for the new
 * visual editor, and says which open in it and come back unchanged:
 *
 *   bun run check:pages [--only-problems] [--report <file.json>]
 *
 * Run it from apps/server, which reads the repo's .env like the server does. It only reads: it runs
 * no migrations, starts no plugins and writes nothing to the database. It exits with 1 when any page
 * would not convert, so it can gate a rollout.
 */
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { connect } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { DEFAULT_DATABASE_URL, prepareLocalUrl } from '@funa-cms/db/local-url'
import { asc, gt } from 'drizzle-orm'
import { type CheckedPage, checkPage, isBuilt, summarize } from '../services/editor-check'

const USAGE = `Usage: bun run check:pages [options]

  --only-problems   Print only the pages that are partial or failed.
  --report <file>   Save every page's result as JSON.`

const BATCH = 200

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      'only-problems': { type: 'boolean', default: false },
      report: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    return 0
  }
  const env = process.env
  const handle = await connect({
    url: prepareLocalUrl(env['DATABASE_URL'] || DEFAULT_DATABASE_URL),
    authToken: env['DATABASE_AUTH_TOKEN'] || undefined,
  })
  try {
    const { db, schema } = commonQueries(handle)
    const checked: CheckedPage[] = []
    let after = ''
    for (;;) {
      const rows = await db
        .select({
          id: schema.posts.id,
          type: schema.posts.type,
          slug: schema.posts.slug,
          title: schema.posts.title,
          status: schema.posts.status,
          contentAst: schema.posts.contentAst,
        })
        .from(schema.posts)
        .where(gt(schema.posts.id, after))
        .orderBy(asc(schema.posts.id))
        .limit(BATCH)
      for (const row of rows) {
        checked.push({
          id: row.id,
          type: row.type,
          slug: row.slug,
          title: row.title,
          status: row.status,
          built: isBuilt(row.contentAst),
          check: checkPage(row.contentAst),
        })
      }
      const last = rows.at(-1)
      if (!last || rows.length < BATCH) break
      after = last.id
    }

    const summary = summarize(checked)
    console.log(`Checked ${summary.total} on ${handle.driver}, without changing anything.\n`)
    for (const page of checked) {
      if (values['only-problems'] && page.check.status === 'converted') continue
      const mark = { converted: 'ok     ', partial: 'partial', failed: 'FAILED ' }[
        page.check.status
      ]
      const kind = page.built ? 'built' : 'text'
      console.log(`  ${mark}  ${page.type.padEnd(8)} ${page.slug.padEnd(28)} ${kind}`)
      for (const note of page.check.notes) console.log(`            - ${note}`)
      if (page.check.pluginBlocks.length > 0) {
        console.log(
          `            - Plugin blocks, kept as they are: ${page.check.pluginBlocks.join(', ')}`,
        )
      }
    }
    console.log(
      `\n  ${summary.converted} convert cleanly, ${summary.partial} partly, ${summary.failed} fail.` +
        `\n  ${summary.built} are laid out with the page builder; ${summary.savedByNewEditor} were saved by the new editor;` +
        ` ${summary.usingRichStyles} use the richer styles.`,
    )
    if (values.report) {
      await writeFile(values.report, `${JSON.stringify({ summary, pages: checked }, null, 2)}\n`)
      console.log(`  Full report: ${values.report}`)
    }
    return summary.failed > 0 ? 1 : 0
  } finally {
    await handle.close()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error)
    process.exit(2)
  })
