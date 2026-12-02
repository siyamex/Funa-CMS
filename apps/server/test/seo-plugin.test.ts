import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { seoPlugin } from '@funa-cms/plugin-seo/server'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/** The SEO plugin, installed with the site's code, turned on and set up through the API. */
describe('the SEO plugin', () => {
  let server: TestServer
  let cookie = ''

  beforeAll(async () => {
    server = await startTestServer(
      'libsql',
      {},
      { installedPlugins: [seoPlugin], reloadable: true },
    )
    await server.setUp()
    cookie = await server.signIn(ADMIN.email, ADMIN.password)
  }, 60_000)
  afterAll(() => server.stop())

  const setting = (key: string, value: unknown) => json('PUT', `/api/settings/${key}`, { value })
  const json = (method: string, path: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const head = async (path: string) =>
    (
      (await (await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)).json()) as {
        head: { kind: string; key?: string; content?: string; text?: string; data?: unknown }[]
      }
    ).head

  test('turned on with settings, it shapes every page’s head', async () => {
    await setting('site.general', {
      title: 'Harbour Notes',
      tagline: '',
      url: 'https://harbour.example',
      locale: 'en',
      direction: 'ltr',
      timezone: 'UTC',
      postsPerPage: 10,
      discourageSearchEngines: false,
    })
    const on = await setting('plugins.active', [
      {
        slug: 'seo',
        options: {
          separator: '|',
          twitterHandle: '@harbournotes',
          defaultImage: '/media/cover.jpg',
          verification: { google: 'abc123' },
          identity: { kind: 'Organization', name: 'Harbour Trust' },
        },
      },
    ])
    expect(on.status).toBe(200)

    const created = await json('POST', '/api/posts', {
      type: 'post',
      slug: 'tides',
      title: 'Tide tables',
      status: 'published',
      publishedAt: new Date(Date.now() - 60_000).toISOString(),
      contentAst: { type: 'doc', content: [] },
      meta: { seoFocus: 'tide tables' },
    })
    expect(created.status).toBe(201)
    const post = (await created.json()) as {
      id: string
      meta: Record<string, unknown>
      path: string
    }
    expect(post.meta['seoFocus']).toBe('tide tables')

    const postHead = await head(post.path)
    expect(postHead.find((tag) => tag.kind === 'title')?.text).toBe('Tide tables | Harbour Notes')
    expect(postHead.find((tag) => tag.key === 'twitter:site')?.content).toBe('@harbournotes')
    expect(postHead.find((tag) => tag.key === 'og:image')?.content).toBe(
      'https://harbour.example/media/cover.jpg',
    )

    const home = await head('/')
    expect(home.find((tag) => tag.key === 'google-site-verification')?.content).toBe('abc123')
    expect(
      home.some(
        (tag) => tag.kind === 'jsonld' && JSON.stringify(tag.data).includes('Harbour Trust'),
      ),
    ).toBe(true)
    // Search results are kept out of search engines already; the plugin keeps them that way.
    expect((await head('/search?q=tide')).find((tag) => tag.key === 'robots')?.content).toContain(
      'noindex',
    )
  })

  test('a keyphrase that’s too long is refused with the post, and bad settings aren’t saved', async () => {
    const long = await json('POST', '/api/posts', {
      type: 'post',
      slug: 'long',
      title: 'Long',
      contentAst: { type: 'doc', content: [] },
      meta: { seoFocus: 'x'.repeat(101) },
    })
    expect(long.status).toBe(400)
    const bad = await setting('plugins.active', [
      { slug: 'seo', options: { defaultImage: 'javascript:alert(1)' } },
    ])
    expect(bad.status).toBe(400)
    const error = ((await bad.json()) as { error: { code: string; details: { path: string }[] } })
      .error
    expect(error.code).toBe('invalid_plugin_options')
    expect(error.details[0]?.path).toBe('0.options.defaultImage')
  })
})
