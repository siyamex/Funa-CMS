/**
 * Runs the Postgres tests apart from the rest, one test file per process. PGlite commits over 1.2 GB
 * by itself and grows as a suite runs, so this keeps `bun run check` usable on machines with little
 * memory to spare.
 *
 * This is a script rather than a package.json command because the pattern contains `^`, which is an
 * escape character to cmd.exe. On Windows the anchor is lost and every test ends up in one process.
 */
import { Glob } from 'bun'

const TEST_TIMEOUT_MS = '60000'

async function run(args: string[]): Promise<void> {
  const child = Bun.spawn([process.execPath, 'test', ...args, '--timeout', TEST_TIMEOUT_MS], {
    stdio: ['inherit', 'inherit', 'inherit'],
  })
  const exitCode = await child.exited
  if (exitCode !== 0) process.exit(exitCode)
}

await run(['--test-name-pattern', '^(?!.*postgres)'])

const testFiles = await Array.fromAsync(new Glob('test/**/*.test.{ts,tsx}').scan({ dot: false }))
for (const file of testFiles.sort()) {
  // A file with no Postgres tests would match nothing, and Bun reports that as a failure.
  const usesPostgres = /describe\.each\(engineNames\)|describe\('postgres/.test(
    await Bun.file(file).text(),
  )
  if (usesPostgres) await run([`./${file}`, '--test-name-pattern', 'postgres'])
}
