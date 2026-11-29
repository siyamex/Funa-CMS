import { describe, expect, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { Miniflare } from 'miniflare'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

/**
 * Uses the CLI in its own process. Repeated `Bun.build` calls in one process fail on Windows with
 * "Unexpected reading file" for files an earlier build already read.
 */
const bundle = async (entry: string, target: 'browser' | 'node' = 'browser') => {
  const build = Bun.spawn(
    [
      process.execPath,
      'build',
      path(entry),
      `--target=${target}`,
      '--format=esm',
      '--conditions=workerd',
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const [code, errors, exitCode] = await Promise.all([
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
    build.exited,
  ])
  if (exitCode !== 0) throw new Error(`Bundling ${entry} failed: ${errors}`)
  return code
}

/** The bundler marks each included file with a comment holding its path. */
const includedFiles = (code: string) =>
  code.split('\n').filter((line) => line.startsWith('// ') && line.includes('node_modules'))

describe('entry points stay lean', () => {
  test.each([
    ['the server entry', '../src/index.ts'],
    ['the admin entry', '../src/admin.ts'],
  ])('%s bundles no React and no database driver', async (_label, entry) => {
    const files = includedFiles(await bundle(entry))
    const forbidden = /[/\\](react|react-dom|drizzle-orm|postgres|@libsql|miniflare)[/\\@]/
    expect(files.filter((file) => forbidden.test(file))).toEqual([])
  })
})

describe('on Cloudflare Workers', () => {
  test('hooks, plugins, validation, timeouts and the recursion guard all work', async () => {
    // The browser target replaces `node:async_hooks` with an empty stub, and workerd provides the real
    // module under `nodejs_compat`, so this keeps the import as it is.
    const script = await bundle('./fixtures/worker.ts', 'node')
    const miniflare = new Miniflare({
      modules: [{ type: 'ESModule', path: 'worker.js', contents: script }],
      compatibilityDate: '2026-01-01',
      compatibilityFlags: ['nodejs_compat'],
    })
    try {
      const response = await miniflare.dispatchFetch('http://localhost/')
      const text = await response.text()
      expect(response.status, text).toBe(200)
      const result = JSON.parse(text)

      expect(result.statuses).toEqual([
        { slug: 'shop', version: '1.0.0', state: 'active', message: null },
      ])
      expect(result.title).toBe('Hello!')
      expect(result.metaRejected).toBe(true)
      expect(result.astKept).toEqual({ type: 'doc', content: [] })
      expect(result.html).toBe('<p>body</p><!-- shop -->')
      expect(result.signalAborted).toBe(true)
      expect(result.frozen).toBe(true)
      expect(result.recursion).toBe(true)
      expect(result.deferredRan).toBe(true)
      expect(result.tags).toEqual([
        { kind: 'meta', attribute: 'name', key: 'currency', content: 'BDT' },
      ])
      expect(result.failures).toEqual(['post:beforeRender', 'post:afterRender'])
    } finally {
      await miniflare.dispose()
    }
  }, 60_000)
})
