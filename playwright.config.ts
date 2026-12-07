import { defineConfig } from '@playwright/test'

/**
 * Browser tests of the visual editor against a running CMS and site. Start both, then:
 *
 *   E2E_EMAIL=you@example.com E2E_PASSWORD=… bun run e2e
 *
 * The account needs to be able to publish pages. Use a development site: the tests make pages and
 * delete them again. They use the browser already installed (Edge, or set E2E_BROWSER=chrome).
 */
export default defineConfig({
  testDir: './e2e',
  // One at a time: they share an account, and sign-in is rate limited.
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
  outputDir: './e2e/.results',
  use: {
    baseURL: process.env['E2E_URL'] ?? 'http://localhost:3000',
    channel: process.env['E2E_BROWSER'] ?? 'msedge',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
})
