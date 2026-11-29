import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { capabilityForSetting } from '../src/services/settings'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * The site's own code: CSS for the site and for a page, and HTML elements. Only super admins may add
 * or change any of it; editors may still edit pages that have it, move it and take it away. The CSS
 * reaches themes after the theme's own styles, made safe inside a `<style>` element.
 */
type Json = Record<string, unknown>
interface Saved {
  id: string
  version: number
  contentAst: { content: Json[] }
}

const html = (code: string, extra: Json = {}) => ({
  type: 'html',
  attrs: { code, height: 240, ...extra },
})
const section = (...content: Json[]) => ({ type: 'section', content })
const doc = (...content: Json[]) => ({ type: 'doc', content })
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const published = () => ({
  status: 'published',
  publishedAt: new Date(Date.now() - 1000).toISOString(),
})

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let editor = ''

  const call = (method: string, path: string, body: unknown, cookie: string) =>
    server.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const send = async <T = Saved>(method: string, path: string, body: unknown, cookie = admin) => {
    const response = await call(method, path, body, cookie)
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as T
  }
  const refused = async (response: Response) => {
    expect(response.status).toBe(403)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('code_not_allowed')
    expect(body.error.message).toContain('Only a super admin')
  }
  const page = async (path: string, query = '') => {
    const response = await server.request(`/api/site/page?path=${encodeURIComponent(path)}${query}`)
    expect(response.status).toBe(200)
    return (await response.json()) as { customCss: string | null; route: { kind: string } }
  }

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    editor = (await server.userWithRole('editor')).cookie
  }, 60_000)
  afterAll(() => server.stop())

  test('code.manage is the super admin’s alone', async () => {
    const me = async (cookie: string) =>
      (await (await server.request('/api/me', { headers: { cookie } })).json()) as {
        capabilities: string[]
      }
    expect((await me(admin)).capabilities).toContain('code.manage')
    expect((await me(editor)).capabilities).not.toContain('code.manage')
    expect((await me(editor)).capabilities).not.toContain('site.export')
    // Not merely the site's settings: a role that may change them may not, by that, add code.
    expect(capabilityForSetting('site.css')).toBe('code.manage')
    expect(capabilityForSetting('site.general')).toBe('settings.manage')
  })

  test('an editor can’t give a page CSS or an HTML element', async () => {
    await refused(
      await call(
        'POST',
        '/api/posts',
        {
          type: 'page',
          slug: 'styled',
          title: 'Styled',
          contentAst: doc(),
          meta: { css: 'h1 { color: red }' },
        },
        editor,
      ),
    )
    await refused(
      await call(
        'POST',
        '/api/posts',
        {
          type: 'page',
          slug: 'widget',
          title: 'Widget',
          contentAst: doc(section(html('<script>alert(1)</script>'))),
        },
        editor,
      ),
    )
    // An HTML element with nothing in it runs nothing, so it isn't code.
    const empty = await send(
      'POST',
      '/api/posts',
      {
        type: 'page',
        slug: 'empty-widget',
        title: 'Empty',
        contentAst: doc(section(html('   '))),
      },
      editor,
    )
    expect(empty.id).toBeTruthy()
    // Nor is CSS that's only blank.
    await send(
      'PATCH',
      `/api/posts/${empty.id}`,
      { version: empty.version, meta: { css: ' ' } },
      editor,
    )
  })

  describe('a page a super admin gave code', () => {
    let saved: Saved

    beforeAll(async () => {
      saved = await send('POST', '/api/posts', {
        type: 'page',
        slug: 'with-code',
        title: 'With code',
        meta: { css: '.of-section { outline: 1px solid red }' },
        contentAst: doc(section(text('Before'), html('<b>Hello</b>', { title: 'Greeting' }))),
        ...published(),
      })
    })

    test('an editor can still change everything else, and move the element', async () => {
      saved = await send(
        'PATCH',
        `/api/posts/${saved.id}`,
        {
          version: saved.version,
          title: 'With code, renamed',
          meta: { css: '.of-section { outline: 1px solid red }', seo: { title: 'Code' } },
          // The element moved into a section of its own, first.
          contentAst: doc(
            section(html('<b>Hello</b>', { title: 'Greeting', height: 400 })),
            section(text('Before')),
          ),
        },
        editor,
      )
      expect(saved.version).toBe(2)
    })

    test('but not change the element’s code, or the page’s CSS', async () => {
      await refused(
        await call(
          'PATCH',
          `/api/posts/${saved.id}`,
          { version: saved.version, contentAst: doc(section(html('<b>Hacked</b>'))) },
          editor,
        ),
      )
      await refused(
        await call(
          'PATCH',
          `/api/posts/${saved.id}`,
          { version: saved.version, meta: { css: 'body { display: none }' } },
          editor,
        ),
      )
      // A second copy of code the page has already is no new code.
      saved = await send(
        'PATCH',
        `/api/posts/${saved.id}`,
        {
          version: saved.version,
          contentAst: doc(section(html('<b>Hello</b>'), html('<b>Hello</b>'))),
        },
        editor,
      )
    })

    test('an editor may take code away, but not restore it from an older version', async () => {
      saved = await send(
        'PATCH',
        `/api/posts/${saved.id}`,
        { version: saved.version, meta: {}, contentAst: doc(section(text('No code now'))) },
        editor,
      )
      await refused(
        await call(
          'POST',
          `/api/posts/${saved.id}/revisions/1/restore`,
          { version: saved.version },
          editor,
        ),
      )
      // A super admin can.
      const restored = await send('POST', `/api/posts/${saved.id}/revisions/1/restore`, {
        version: saved.version,
      })
      expect(JSON.stringify(restored.contentAst)).toContain('<b>Hello</b>')
      saved = restored
    })

    test('the site shows the element in a sandboxed frame, and the page’s CSS', async () => {
      const shown = await page('/with-code')
      expect(shown.route.kind).toBe('post')
      expect(shown.customCss).toBe('.of-section { outline: 1px solid red }')
      const html = (shown.route as unknown as { post: { contentHtml: string } }).post.contentHtml
      expect(html).toContain('<iframe srcdoc="&lt;b&gt;Hello&lt;/b&gt;"')
      expect(html).toContain('sandbox="allow-scripts allow-forms allow-popups')
      expect(html).not.toContain('allow-same-origin')
      expect(html).toContain('title="Greeting"')
    })
  })

  test('a page’s CSS is kept to 20,000 characters, for super admins too', async () => {
    const make = (css: string, slug: string) =>
      call(
        'POST',
        '/api/posts',
        { type: 'page', slug, title: slug, contentAst: doc(), meta: { css } },
        admin,
      )
    expect((await make('a'.repeat(20_001), 'css-too-long')).status).toBe(400)
    expect((await make('a'.repeat(20_000), 'css-just-fits')).status).toBe(201)
    expect((await make(42 as unknown as string, 'css-not-text')).status).toBe(400)
  })

  test('imports and other direct saves keep to the same limit', () => {
    // What the server checks a post with itself, as the importers do, not only what the API checks.
    const { create } = server.runtime.content.postSchemasFor('page')
    const page = (css: unknown) => ({
      type: 'page',
      slug: 'direct',
      title: 'Direct',
      contentAst: doc(),
      meta: { css },
    })
    expect(create.safeParse(page('a'.repeat(20_001))).success).toBe(false)
    expect(create.safeParse(page(42)).success).toBe(false)
    expect(create.safeParse(page('p { margin: 0 }')).success).toBe(true)
  })

  test('a change that leaves out its settings keeps them', async () => {
    const page = await send('POST', '/api/posts', {
      type: 'page',
      slug: 'kept-settings',
      title: 'Kept',
      contentAst: doc(),
      meta: { css: 'p { margin: 0 }', seo: { title: 'Kept for search' } },
    })
    // An editor changing only the title: the CSS they may not change stays as it was.
    const renamed = await send<Saved & { meta: Json }>(
      'PATCH',
      `/api/posts/${page.id}`,
      { version: page.version, title: 'Kept, renamed' },
      editor,
    )
    expect(renamed.meta).toEqual({ css: 'p { margin: 0 }', seo: { title: 'Kept for search' } })
  })

  describe('the site’s CSS', () => {
    test('is set by super admins only, and checked', async () => {
      const editorTry = await call(
        'PUT',
        '/api/settings/site.css',
        { value: { css: 'a{}' } },
        editor,
      )
      expect(editorTry.status).toBe(403)
      const tooLong = await call(
        'PUT',
        '/api/settings/site.css',
        { value: { css: 'a'.repeat(50_001) } },
        admin,
      )
      expect(tooLong.status).toBe(400)
      await send('PUT', '/api/settings/site.css', {
        value: {
          css: 'body { --brand: teal } a::after { content: "</style><script>x()</script>" }',
        },
      })
    })

    test('comes before a page’s own, on every page, unable to end its <style>', async () => {
      const home = await page('/')
      expect(home.customCss).toBe(
        'body { --brand: teal } a::after { content: "\\3c /style>\\3c script>x()\\3c /script>" }',
      )
      expect(home.customCss).not.toContain('<')
      const withCode = await page('/with-code')
      expect(withCode.customCss).toBe(`${home.customCss}\n.of-section { outline: 1px solid red }`)
    })

    test('a draft shown through a preview link brings its own CSS', async () => {
      const draft = await send('POST', '/api/posts', {
        type: 'page',
        slug: 'draft-styled',
        title: 'Draft styled',
        contentAst: doc(),
        meta: { css: 'h1 { letter-spacing: 1px }' },
      })
      const link = await send<{ token: string }>('POST', `/api/posts/${draft.id}/preview-links`, {
        days: 1,
      })
      const shown = await page('/', `&preview=${link.token}`)
      expect(shown.customCss).toContain('h1 { letter-spacing: 1px }')
    })

    test('emptied, it leaves nothing', async () => {
      await send('PUT', '/api/settings/site.css', { value: { css: '' } })
      expect((await page('/')).customCss).toBeNull()
    })
  })
})
