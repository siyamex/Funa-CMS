import { type APIRequestContext, expect, type Page, request, test } from '@playwright/test'

const email = process.env['E2E_EMAIL']
const password = process.env['E2E_PASSWORD']
const siteUrl = process.env['E2E_SITE_URL'] ?? 'http://localhost:4321'

const text = (value: string) => ({ type: 'text', text: value })
const content = {
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: { width: 'contained' },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('First heading')] },
        { type: 'paragraph', content: [text('Some words.')] },
      ],
    },
  ],
}

let api: APIRequestContext
let state: Awaited<ReturnType<APIRequestContext['storageState']>>
let turnedOn = false
let me = ''
const made: string[] = []

test.skip(!email || !password, 'Set E2E_EMAIL and E2E_PASSWORD to run the browser tests')

test.beforeAll(async ({ baseURL }) => {
  const origin = baseURL as string
  api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  const signedIn = await api.post('/api/auth/sign-in/email', { data: { email, password } })
  expect(signedIn.ok(), 'signing in').toBe(true)
  state = await api.storageState()
  me = ((await (await api.get('/api/me')).json()) as { id: string }).id
  const settings = (await (await api.get('/api/settings/public')).json()) as {
    visualEditor: { site: boolean; users: string[] }
  }
  const flag = settings.visualEditor
  if (!flag.site && !flag.users.includes(me)) {
    const saved = await api.put('/api/settings/editor.visual', {
      data: { value: { ...flag, users: [...flag.users, me] } },
    })
    expect(saved.ok(), 'turning the new editor on needs an account that manages settings').toBe(
      true,
    )
    turnedOn = true
  }
})

test.afterAll(async () => {
  if (!api) return
  for (const id of made) {
    await api.delete(`/api/posts/${id}`)
    await api.delete(`/api/posts/${id}`)
  }
  if (turnedOn) {
    const settings = (await (await api.get('/api/settings/public')).json()) as {
      visualEditor: { site: boolean; users: string[] }
    }
    const users = settings.visualEditor.users.filter((id) => id !== me)
    await api.put('/api/settings/editor.visual', {
      data: { value: { ...settings.visualEditor, users } },
    })
  }
  await api.dispose()
})

async function makePage(extra: Record<string, unknown> = {}) {
  const slug = `e2e-${Date.now()}-${made.length}`
  const response = await api.post('/api/posts', {
    data: { type: 'page', slug, title: 'Browser test', contentAst: content, ...extra },
  })
  expect(response.status(), await response.text()).toBe(201)
  const { id } = (await response.json()) as { id: string }
  made.push(id)
  return { id, slug }
}

async function openEditor(page: Page, id: string) {
  await page.context().addCookies(state.cookies)
  await page.goto(`/admin/content/page/edit?id=${id}`)
  await page.getByRole('button', { name: /new editor/ }).click()
  const canvas = page.frameLocator('iframe[title="The page being edited"]')
  await expect(canvas.getByRole('heading', { name: 'First heading' })).toBeVisible()
  return canvas
}

test('words typed on the page are saved', async ({ page }) => {
  const { id } = await makePage()
  const canvas = await openEditor(page, id)
  const heading = canvas.locator('h2')
  await heading.click()
  await heading.dblclick()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('Changed in the browser')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => await (await api.get(`/api/posts/${id}`)).text())
    .toContain('Changed in the browser')
})

test('an element can be duplicated, and the change undone', async ({ page }) => {
  const { id } = await makePage()
  const canvas = await openEditor(page, id)
  await canvas.locator('p').click()
  await page.keyboard.press('Control+D')
  await expect(canvas.locator('p')).toHaveCount(2)
  await page.keyboard.press('Control+Z')
  await expect(canvas.locator('p')).toHaveCount(1)
})

test('a live page changes for visitors only when published', async ({ page }) => {
  const { id, slug } = await makePage({
    status: 'published',
    publishedAt: new Date(Date.now() - 5000).toISOString(),
  })
  const canvas = await openEditor(page, id)
  await canvas.locator('p').click()
  await page.keyboard.press('Control+D')
  await expect(page.getByText('Draft kept, not published')).toBeVisible()
  // Paragraphs only: the same words are in the page's description for search engines too.
  const shown = async () => {
    const html = await (await fetch(`${siteUrl}/${slug}`)).text()
    return html.match(/<p[^>]*>Some words\.<\/p>/g)?.length
  }
  expect(await shown()).toBe(1)

  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect
    .poll(async () => (await (await api.get(`/api/posts/${id}/draft`)).json()) as unknown)
    .toEqual({ draft: null })
  await expect.poll(shown).toBe(2)
})
