import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { createLocalStorage } from '../src/media/storage-local'
import { ADMIN, startTestServer, type TestServer } from './helpers'
import { testPng } from './images'

/**
 * The site's forms: what's sent, checked against the published form; files kept privately; bots and
 * floods turned away; the inbox; and email notices.
 */
type Json = Record<string, unknown>
const FORM = 'contactform000001'.slice(0, 16)
const DRAFT_FORM = 'draftform0000001'
const SAVED_FORM = 'savedform0000001'
const field = (name: string, kind: string, extra: Json = {}) => ({
  type: 'formField',
  attrs: { name, kind, label: `The ${name}`, ...extra },
})
const form = (formId: string, ...content: Json[]) => ({
  type: 'form',
  attrs: { formId, name: `Form ${formId.slice(0, 5)}`, successMessage: 'Got it' },
  content,
})
const doc = (...content: Json[]) => ({ type: 'doc', content: [{ type: 'section', content }] })
const SITE = 'http://localhost:3000'

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let author = ''
  let dir = ''
  let storage: ReturnType<typeof createLocalStorage>

  const send = async <T = Json>(method: string, path: string, body?: unknown, cookie = admin) => {
    const response = await server.request(path, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return (response.status === 204 ? undefined : await response.json()) as T
  }

  /** A visitor sending a form, as a browser would, from a page of the site. */
  const submit = (
    fields: Record<string, string | string[] | File>,
    options: { json?: boolean; referer?: string; origin?: string; ip?: string } = {},
  ) => {
    const body = new FormData()
    for (const [key, value] of Object.entries(fields)) {
      for (const each of Array.isArray(value) ? value : [value]) body.append(key, each)
    }
    return server.request(
      '/api/forms/submit',
      {
        method: 'POST',
        headers: {
          origin: options.origin ?? SITE,
          referer: options.referer ?? `${SITE}/contact?from=menu`,
          ...(options.json === false ? {} : { accept: 'application/json' }),
        },
        body,
      },
      options.ip,
    )
  }
  const good = { of_form: FORM, who: 'Ada', mail: 'ada@example.com', topic: 'Help' }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of forms '))
    storage = createLocalStorage(dir)
    server = await startTestServer(
      name,
      { MAIL_PROVIDER: 'log' },
      { media: { storage, images: null } },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    author = (await server.userWithRole('author')).cookie
    const published = {
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
    }
    await send('POST', '/api/posts', {
      type: 'page',
      slug: 'contact',
      title: 'Contact',
      meta: {},
      contentAst: doc(
        form(
          FORM,
          field('who', 'text', { required: true }),
          field('mail', 'email', { required: true }),
          field('topic', 'select', { options: ['Sales', 'Help'] }),
          field('photo', 'file'),
        ),
      ),
      ...published,
    })
    await send('POST', '/api/posts', {
      type: 'page',
      slug: 'unfinished',
      title: 'Unfinished',
      meta: {},
      contentAst: doc(form(DRAFT_FORM, field('who', 'text'))),
    })
    await send('POST', '/api/posts', {
      type: 'pattern',
      slug: 'newsletter',
      title: 'Newsletter',
      meta: { synced: true },
      contentAst: doc(form(SAVED_FORM, field('mail', 'email', { required: true }))),
      ...published,
    })
  }, 60_000)
  afterAll(async () => {
    await server?.stop()
    removeDir(dir)
  })

  test('a good answer is kept, labelled as asked, and the form’s thanks comes back', async () => {
    const response = await submit({ ...good, sneaky: 'not a question' })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { id: string; message: string }
    expect(body.message).toBe('Got it')
    const kept = await send<{
      formName: string
      status: string
      answers: { name: string; label: string; kind: string; value: unknown }[]
    }>('GET', `/api/forms/submissions/${body.id}`)
    expect(kept.formName).toBe('Form conta')
    expect(kept.status).toBe('new')
    expect(kept.answers).toEqual([
      { name: 'who', label: 'The who', kind: 'text', value: 'Ada' },
      { name: 'mail', label: 'The mail', kind: 'email', value: 'ada@example.com' },
      { name: 'topic', label: 'The topic', kind: 'select', value: 'Help' },
    ])
  })

  test('answers that need another look say why, field by field', async () => {
    const response = await submit({ of_form: FORM, who: '', mail: 'nope', topic: 'Other' })
    expect(response.status).toBe(422)
    const body = (await response.json()) as { error: { details: { errors: Json } } }
    expect(body.error.details.errors).toEqual({
      who: 'This one is needed.',
      mail: 'Write an email address, such as name@example.com.',
      topic: 'Choose from the options given.',
    })
  })

  test('without the script, the reader goes back to the page, at the form’s note', async () => {
    const sent = await submit(good, { json: false })
    expect(sent.status).toBe(303)
    expect(sent.headers.get('location')).toBe(`/contact?from=menu#of-form-${FORM}-sent`)
    const failed = await submit({ of_form: FORM }, { json: false })
    expect(failed.headers.get('location')).toBe(`/contact?from=menu#of-form-${FORM}-failed`)
    // Never sent elsewhere by a referer that isn't the site's.
    const elsewhere = await submit(good, { json: false, referer: 'https://evil.example/phish' })
    expect(elsewhere.headers.get('location')).toBe(`/#of-form-${FORM}-sent`)
  })

  test('only the site’s own pages can post, only to published forms, or saved ones', async () => {
    expect((await submit(good, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await submit({ ...good, of_form: DRAFT_FORM })).status).toBe(404)
    expect((await submit({ ...good, of_form: 'nosuchform000000' })).status).toBe(404)
    expect((await submit({ ...good, of_form: '../../etc' })).status).toBe(404)
    expect((await submit({ of_form: SAVED_FORM, mail: 'saved@example.com' })).status).toBe(201)
  })

  test('a saved section’s form takes nothing while the section isn’t published', async () => {
    const { items } = await send<{ items: { id: string; slug: string; version: number }[] }>(
      'GET',
      '/api/posts?type=pattern',
    )
    const newsletter = items.find((item) => item.slug === 'newsletter')
    if (!newsletter) throw new Error('The saved section is missing')
    const full = await send<{ version: number }>('GET', `/api/posts/${newsletter.id}`)
    const draft = await send<{ version: number }>('PATCH', `/api/posts/${newsletter.id}`, {
      version: full.version,
      status: 'draft',
    })
    expect((await submit({ of_form: SAVED_FORM, mail: 'draft@example.com' })).status).toBe(404)
    await send('PATCH', `/api/posts/${newsletter.id}`, {
      version: draft.version,
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
    })
    expect((await submit({ of_form: SAVED_FORM, mail: 'back@example.com' })).status).toBe(201)
  })

  test('a saved section’s form takes nothing while the section isn’t published', async () => {
    const { items } = await send<{ items: { id: string; slug: string; version: number }[] }>(
      'GET',
      '/api/posts?type=pattern',
    )
    const newsletter = items.find((item) => item.slug === 'newsletter')
    if (!newsletter) throw new Error('The saved section is missing')
    const full = await send<{ version: number }>('GET', `/api/posts/${newsletter.id}`)
    const draft = await send<{ version: number }>('PATCH', `/api/posts/${newsletter.id}`, {
      version: full.version,
      status: 'draft',
    })
    expect((await submit({ of_form: SAVED_FORM, mail: 'draft@example.com' })).status).toBe(404)
    await send('PATCH', `/api/posts/${newsletter.id}`, {
      version: draft.version,
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
    })
    expect((await submit({ of_form: SAVED_FORM, mail: 'back@example.com' })).status).toBe(201)
  })

  test('a file question left empty sends what a browser sends, and is no file at all', async () => {
    // Exactly as Chrome sends an empty file input: a part with an empty file name and no bytes.
    const boundary = '----of-boundary'
    const CRLF = '\r\n'
    const part = (headers: string, body: string) =>
      `--${boundary}${CRLF}${headers}${CRLF}${CRLF}${body}${CRLF}`
    const body =
      part('Content-Disposition: form-data; name="of_form"', FORM) +
      part('Content-Disposition: form-data; name="who"', 'Ada') +
      part('Content-Disposition: form-data; name="mail"', 'ada@example.com') +
      part(
        `Content-Disposition: form-data; name="photo"; filename=""${CRLF}Content-Type: application/octet-stream`,
        '',
      ) +
      `--${boundary}--${CRLF}`
    const response = await server.request('/api/forms/submit', {
      method: 'POST',
      headers: {
        origin: SITE,
        referer: `${SITE}/contact`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`/contact#of-form-${FORM}-sent`)
  })

  test('a bot filling in the trap is thanked, and nothing is kept', async () => {
    const before = await send<{ items: unknown[] }>(
      'GET',
      `/api/forms/submissions?form=${FORM}&limit=100`,
    )
    const response = await submit({ ...good, of_website: 'http://spam.example' })
    expect(response.status).toBe(201)
    const after = await send<{ items: unknown[] }>(
      'GET',
      `/api/forms/submissions?form=${FORM}&limit=100`,
    )
    expect(after.items).toHaveLength(before.items.length)
  })

  test('one address sending too many in a while is turned away', async () => {
    const statuses: number[] = []
    for (let n = 0; n < 11; n += 1) statuses.push((await submit(good, { ip: '10.250.0.9' })).status)
    expect(statuses.slice(0, 10).every((status) => status === 201)).toBe(true)
    expect(statuses[10]).toBe(429)
  })

  test('a file is kept privately: never at a public address, downloaded only by those allowed', async () => {
    const photo = new File([await testPng(40, 30)], '../../me <photo>.png', { type: 'image/png' })
    const response = await submit({ ...good, photo })
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }
    const kept = await send<{
      files: { id: string; name: string; mimeType: string }[]
      answers: { name: string; value: string }[]
    }>('GET', `/api/forms/submissions/${id}`)
    const [file] = kept.files
    expect(file?.name).toBe('me <photo>.png')
    expect(kept.answers.find((answer) => answer.name === 'photo')?.value).toBe('me <photo>.png')

    const download = await server.request(`/api/forms/submissions/${id}/files/${file?.id}`, {
      headers: { cookie: admin },
    })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-type')).toBe('image/png')
    expect(download.headers.get('content-disposition')).toStartWith('attachment;')
    expect(download.headers.get('cache-control')).toBe('private, no-store')
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(0)
    const refused = await server.request(`/api/forms/submissions/${id}/files/${file?.id}`, {
      headers: { cookie: author },
    })
    expect(refused.status).toBe(403)

    // Nothing under forms/ is ever served by /media/.
    const { commonQueries } = await import('@funa-cms/db/common')
    const { db, schema } = commonQueries(server.handle)
    const [row] = await db.select().from(schema.formFiles)
    expect(row?.storageKey).toMatch(/^forms\/\d{4}\/\d{2}\/[0-9A-Z]{26}\/[0-9a-f]{32}\.png$/)
    expect((await server.request(`/media/${row?.storageKey}`)).status).toBe(404)

    // Deleting it deletes its file too.
    await send('DELETE', `/api/forms/submissions/${id}`)
    expect(await storage.head(row?.storageKey ?? '')).toBeNull()
  })

  test('a file is judged by what it is, not what it’s called', async () => {
    const disguised = new File(['<script>alert(1)</script>'], 'photo.png', { type: 'image/png' })
    const response = await submit({ ...good, photo: disguised })
    expect(response.status).toBe(422)
    const body = (await response.json()) as { error: { details: { errors: Json } } }
    expect(body.error.details.errors['photo']).toContain('PDF')
  })

  test('the inbox lists forms with what’s new, filters spam, and handles each one', async () => {
    const forms = await send<{
      items: { formId: string; name: string; unread: number; total: number }[]
      mailConfigured: boolean
    }>('GET', '/api/forms')
    const contact = forms.items.find((each) => each.formId === FORM)
    expect(contact?.unread).toBe(contact?.total)
    expect(forms.mailConfigured).toBe(true)

    const list = await send<{ items: { id: string }[] }>(
      'GET',
      `/api/forms/submissions?form=${FORM}`,
    )
    const first = list.items[0]?.id ?? ''
    await send('PATCH', `/api/forms/submissions/${first}`, { status: 'spam' })
    const notSpam = await send<{ items: { id: string }[] }>(
      'GET',
      `/api/forms/submissions?form=${FORM}&limit=100`,
    )
    expect(notSpam.items.map((item) => item.id)).not.toContain(first)
    const spam = await send<{ items: { id: string }[] }>(
      'GET',
      `/api/forms/submissions?status=spam`,
    )
    expect(spam.items.map((item) => item.id)).toContain(first)
    const after = await send<{ items: { formId: string; total: number }[] }>('GET', '/api/forms')
    expect(after.items.find((each) => each.formId === FORM)?.total).toBe((contact?.total ?? 0) - 1)

    // Not for those who don't handle forms.
    expect((await server.request('/api/forms', { headers: { cookie: author } })).status).toBe(403)
  })

  test('a form downloads as a spreadsheet, with nothing a spreadsheet would run', async () => {
    await submit({ of_form: FORM, who: '=HYPERLINK("http://evil")', mail: 'x@example.com' })
    const response = await server.request(`/api/forms/${FORM}/export`, {
      headers: { cookie: admin },
    })
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    const csv = await response.text()
    expect(csv.split('\r\n')[0]).toBe('Sent,Status,The who,The mail,The topic')
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`)
  })

  test('a notice goes to the address chosen, replying to the sender', async () => {
    const logged = spyOn(console, 'info').mockImplementation(() => {})
    try {
      await submit(good)
      expect(logged.mock.calls.some((call) => String(call[0]).startsWith('[mail]'))).toBe(false)
      await send('PUT', '/api/settings/forms.notify', { value: { email: 'owner@example.com' } })
      await submit({ ...good, who: 'Grace' })
      const notice = logged.mock.calls
        .map((call) => String(call[0]))
        .find((line) => line.startsWith('[mail]'))
      expect(notice).toContain('To owner@example.com: New message from “Form conta”')
      expect(notice).toContain('The who:\nGrace')
      expect(notice).toContain('/admin/forms?submission=')
    } finally {
      logged.mockRestore()
    }
  })
})
