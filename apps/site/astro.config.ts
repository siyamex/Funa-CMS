import { fileURLToPath } from 'node:url'
import cloudflare from '@astrojs/cloudflare'
import node from '@astrojs/node'
import { defineConfig, envField } from 'astro/config'

/**
 * The public website. It renders pages from `GET /api/site/page` with the active theme, and runs
 * either beside the API (which forwards readers' requests here) or on its own.
 *
 * `SITE_TARGET=cloudflare` builds it as a Worker, into `dist-worker`. Otherwise it builds a Node or Bun
 * server into `dist`.
 */
const target = process.env['SITE_TARGET'] === 'cloudflare' ? 'cloudflare' : 'node'
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  output: 'server',
  outDir: target === 'cloudflare' ? './dist-worker' : './dist',
  adapter:
    target === 'cloudflare'
      ? // Images come resized from the API, so Astro's own image service isn't needed.
        cloudflare({ imageService: 'passthrough' })
      : node({ mode: 'standalone' }),
  // Nothing here uses sessions, and on Workers they would need a KV namespace of their own.
  session: false,
  // The API decides what each address is, including which spelling is canonical.
  trailingSlash: 'ignore',
  env: {
    schema: {
      API_URL: envField.string({
        context: 'server',
        access: 'secret',
        url: true,
        default: 'http://127.0.0.1:3000',
      }),
    },
    validateSecrets: true,
  },
  vite: {
    resolve: {
      // How the site reaches the API: plain fetch, or the API service binding on Workers.
      alias: {
        '@site/api-fetch': here(`./src/lib/api-fetch.${target}.ts`),
      },
    },
    // Themes are workspace packages of `.astro` files, so they must be compiled with the site.
    ssr: { noExternal: [/^@funa-cms\//] },
    // Scripts and styles are always files, never inlined: browsers cache them across pages, and a
    // strict Content-Security-Policy can allow them by origin.
    build: {
      assetsInlineLimit: 0,
      rollupOptions: {
        output: {
          // Astro names a page's stylesheet after the page, and the catch-all page is `[...path]`,
          // which came out as `_..<hash>.css`: valid, but confusing in logs and easy to mistake for
          // a path going up a folder. Names keep to letters, digits, `-` and `_`.
          assetFileNames: (asset: { names?: string[] }) => {
            const name = (asset.names?.[0] ?? 'asset').replace(/\.[^.]*$/, '')
            const clean = name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
            return `_astro/${clean || 'page'}.[hash][extname]`
          },
        },
      },
    },
  },
})
