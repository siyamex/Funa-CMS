import { connect } from './connect'
import { DEFAULT_DATABASE_URL, prepareLocalUrl } from './local-url'
import { migrateDatabase } from './migrate'
import { seedDatabase } from './seed'

const USAGE = 'Usage: cli.ts <migrate|seed>'

async function main(): Promise<void> {
  const command = process.argv[2]
  if (command !== 'migrate' && command !== 'seed') throw new Error(USAGE)

  const url = prepareLocalUrl(process.env['DATABASE_URL'] || DEFAULT_DATABASE_URL)
  const handle = await connect({ url, authToken: process.env['DATABASE_AUTH_TOKEN'] || undefined })
  try {
    if (command === 'migrate') await migrateDatabase(handle)
    else await seedDatabase(handle)
    console.log(`${command} complete (${handle.driver})`)
  } finally {
    await handle.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
