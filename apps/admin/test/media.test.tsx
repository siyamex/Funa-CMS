import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, type Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { removeDir } from '../../../packages/db/test/engines'
import { createSharpProcessor } from '../../server/src/media/sharp'
import { createLocalStorage } from '../../server/src/media/storage-local'
import { MAX_IMAGE_PIXELS } from '../../server/src/services/media'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { testPng } from '../../server/test/images'
import { createBrowser, htmlOf, openAdmin } from './browser'

afterEach(() => cleanup())

interface ServerMedia {
  id: string
  filename: string
  altText: string | null
  url: string
  variants: { format: string; width: number; height: number; url: string }[]
}

let server: TestServer
let dir = ''
const cookies = {} as Record<Role, string>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'of admin media '))
  server = await startTestServer(
    'libsql',
    {},
    {
      media: {
        storage: createLocalStorage(dir),
        images: createSharpProcessor({ maxPixels: MAX_IMAGE_PIXELS }),
      },
    },
  )
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  for (const role of ['editor', 'author', 'contributor'] as const) {
    cookies[role] = (await server.userWithRole(role)).cookie
  }
})
afterAll(async () => {
  await server.stop()
  await removeDir(dir)
})

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

/** Uploads through the API as `role`, for tests about what happens afterwards. */
async function uploadAs(
  role: Role,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  altText?: string,
) {
  const form = new FormData()
  form.append('file', new File([bytes], name))
  if (altText) form.append('altText', altText)
  const response = await server.request('/api/media', {
    method: 'POST',
    headers: { cookie: cookies[role] },
    body: form,
  })
  if (response.status !== 201) throw new Error(await response.text())
  return (await response.json()) as ServerMedia
}

const getMedia = async (id: string) => {
  const response = await server.request(`/api/media/${id}`, { headers: { cookie: cookies.editor } })
  return {
    status: response.status,
    body: response.status === 200 ? ((await response.json()) as ServerMedia) : null,
  }
}

const pdf = () => new TextEncoder().encode(`%PDF-1.4\n% ${newId()}\n%%EOF`)

describe('the library', () => {
  test('files upload one by one, each reporting its result, and a disguised file is refused', async () => {
    const name = `harbour-${newId().slice(-6).toLowerCase()}.png`
    openAdmin(browserAs('editor'), '/admin/media')
    await screen.findByRole('heading', { name: 'Media' })
    await userEvent.upload(screen.getByLabelText('Choose files to upload'), [
      // The refused file goes first: a failure must not stop the rest of the batch.
      new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'sneaky.png', { type: 'image/png' }),
      new File([await testPng(800, 400)], name, { type: 'image/png' }),
    ])
    const uploads = screen.getByRole('list', { name: 'Uploads' })
    await within(uploads).findByText('Uploaded', {}, { timeout: 10_000 })
    await within(uploads).findByText(/cannot be uploaded/)
    const grid = await screen.findByRole('list', { name: 'Media' })
    await within(grid).findByRole('button', { name })
    expect(htmlOf(within(grid).queryByRole('button', { name: 'sneaky.png' }))).toBeNull()
  }, 20_000)

  test('alt text and captions are edited in the details, and the kinds and search filter', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const image = await uploadAs('editor', `photo-${tag}.png`, await testPng(100, 100))
    await uploadAs('editor', `report-${tag}.pdf`, pdf())

    openAdmin(browserAs('editor'), `/admin/media?search=${tag}`)
    const grid = await screen.findByRole('list', { name: 'Media' })
    await userEvent.click(await within(grid).findByRole('button', { name: `photo-${tag}.png` }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Alt text'), `Boats at dusk ${tag}`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await within(dialog).findByText('Saved')
    expect((await getMedia(image.id)).body?.altText).toBe(`Boats at dusk ${tag}`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    await userEvent.click(screen.getByRole('tab', { name: 'Documents' }))
    // The grid is replaced when the filter changes, so it's looked up afresh.
    await screen.findByRole('button', { name: `report-${tag}.pdf` })
    await waitFor(() =>
      expect(htmlOf(screen.queryByRole('button', { name: `photo-${tag}.png` }))).toBeNull(),
    )
  })

  test('authors see everything but change only their own; editors may delete anyone’s', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const editors = await uploadAs('editor', `editors-${tag}.png`, await testPng(60, 60))

    openAdmin(browserAs('author'), `/admin/media?search=${tag}`)
    const grid = await screen.findByRole('list', { name: 'Media' })
    await userEvent.click(await within(grid).findByRole('button', { name: `editors-${tag}.png` }))
    let dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByLabelText('Alt text') as HTMLTextAreaElement).disabled).toBe(true)
    expect(htmlOf(within(dialog).queryByRole('button', { name: 'Delete' }))).toBeNull()
    cleanup()

    openAdmin(browserAs('editor'), `/admin/media?search=${tag}`)
    const editorGrid = await screen.findByRole('list', { name: 'Media' })
    await userEvent.click(
      await within(editorGrid).findByRole('button', { name: `editors-${tag}.png` }),
    )
    dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))
    await waitFor(() => expect(htmlOf(screen.queryByRole('dialog'))).toBeNull())
    expect((await getMedia(editors.id)).status).toBe(404)
    await screen.findByText('Nothing matches.')
  })

  test('contributors don’t get the library, in the menu, the page or the editor', async () => {
    const view = openAdmin(browserAs('contributor'))
    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    await within(nav).findByRole('link', { name: 'Posts' })
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Media' }))).toBeNull()

    await view.history.push('/admin/media')
    await screen.findByText('Your role doesn’t include the media library.')

    await view.history.push('/admin/content/post/edit')
    await screen.findByRole('toolbar', { name: 'Formatting' })
    expect(htmlOf(screen.queryByRole('button', { name: 'Insert image' }))).toBeNull()
    expect(htmlOf(screen.queryByRole('button', { name: 'Choose image' }))).toBeNull()
  })
})

describe('images in posts', () => {
  test('an image is inserted at its largest resized size, with its own alt text', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const image = await uploadAs(
      'author',
      `sunset-${tag}.png`,
      await testPng(2400, 1200),
      'Library alt',
    )
    const largest = image.variants
      .filter((variant) => variant.format === 'webp')
      .sort((a, b) => b.width - a.width)[0]
    expect(largest?.width).toBe(1920)

    const view = openAdmin(browserAs('author'), '/admin/content/post/edit')
    await screen.findByRole('toolbar', { name: 'Formatting' })
    await userEvent.type(screen.getByLabelText('Title'), `With a picture ${tag}`)
    await userEvent.click(screen.getByRole('button', { name: 'Insert image' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Search the library'), tag)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Search' }))
    await userEvent.click(await within(dialog).findByRole('button', { name: `sunset-${tag}.png` }))
    const alt = within(dialog).getByLabelText('Alt text for this image') as HTMLInputElement
    expect(alt.value).toBe('Library alt')
    await userEvent.clear(alt)
    await userEvent.type(alt, 'A sunset over the harbour')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert image' }))

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='))
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    const response = await server.request(`/api/posts/${id}`, {
      headers: { cookie: cookies.author },
    })
    const post = (await response.json()) as {
      contentAst: { content: { type: string; attrs?: Record<string, unknown> }[] }
      contentHtml: string
    }
    const node = post.contentAst.content.find((block) => block.type === 'image')
    expect(node?.attrs).toMatchObject({
      src: largest?.url,
      alt: 'A sunset over the harbour',
      width: 1920,
      height: 960,
      mediaId: image.id,
    })
    expect(post.contentHtml).toContain(`<img src="${largest?.url}" alt="A sunset over the harbour"`)
    // The library id stays in the document and out of the page's markup.
    expect(post.contentHtml).not.toContain('data-media-id')
  }, 20_000)

  test('a featured image can be chosen, uploaded on the spot, replaced and removed', async () => {
    const tag = newId().slice(-6).toLowerCase()
    const first = await uploadAs('author', `first-${tag}.png`, await testPng(300, 200))
    const response = await server.request('/api/posts', {
      method: 'POST',
      headers: { cookie: cookies.author, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'post',
        slug: newId().toLowerCase(),
        title: 'Featured',
        contentAst: { type: 'doc', content: [] },
      }),
    })
    const post = (await response.json()) as { id: string }
    const featuredOf = async () =>
      (
        (await (
          await server.request(`/api/posts/${post.id}`, { headers: { cookie: cookies.author } })
        ).json()) as { featuredImageId: string | null }
      ).featuredImageId

    openAdmin(browserAs('author'), `/admin/content/post/edit?id=${post.id}`)
    const panel = await screen.findByRole('region', { name: 'Featured image' })
    await userEvent.click(within(panel).getByRole('button', { name: 'Choose image' }))
    let dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: `first-${tag}.png` }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Set featured image' }))
    // An image without alt text is decorative, so it has no image role. Looked up as an element.
    await waitFor(() => expect(panel.querySelector('img')).not.toBeNull())
    await waitFor(async () => expect(await featuredOf()).toBe(first.id), { timeout: 8000 })

    // Uploading inside the picker selects the new file, ready to confirm.
    await userEvent.click(within(panel).getByRole('button', { name: 'Replace image' }))
    dialog = await screen.findByRole('dialog')
    const name = `fresh-${tag}.png`
    await userEvent.upload(
      within(dialog).getByLabelText('Choose files to upload'),
      new File([await testPng(320, 240)], name, { type: 'image/png' }),
    )
    await within(dialog).findByText('Uploaded', {}, { timeout: 10_000 })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Set featured image' }))
    await waitFor(async () => expect(await featuredOf()).not.toBe(first.id), { timeout: 8000 })
    const fresh = await featuredOf()
    expect(fresh).not.toBeNull()

    await userEvent.click(within(panel).getByRole('button', { name: 'Remove featured image' }))
    await within(panel).findByText('No featured image.')
    await waitFor(async () => expect(await featuredOf()).toBeNull(), { timeout: 8000 })
  }, 30_000)
})

describe('the site icon', () => {
  test('is chosen from the library under Settings, says when it won’t look right, and can go', async () => {
    const tag = newId().toLowerCase()
    await uploadAs('super_admin', `wide-${tag}.png`, await testPng(240, 120))
    await uploadAs('super_admin', `square-${tag}.png`, await testPng(256, 256))
    const iconOf = async () =>
      (
        (await (
          await server.request('/api/settings/site.icon', {
            headers: { cookie: cookies.super_admin },
          })
        ).json()) as { value: { mediaId: string | null } }
      ).value.mediaId

    openAdmin(browserAs('super_admin'), '/admin/settings?tab=general')
    const section = (
      await screen.findByRole('heading', { name: 'Site icon' }, { timeout: 10_000 })
    ).closest('section') as HTMLElement
    await within(section).findByText('No icon: browsers show their own.')

    await userEvent.click(within(section).getByRole('button', { name: 'Choose an icon' }))
    let dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: `wide-${tag}.png` }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use as the site icon' }))
    await within(section).findByText('It isn’t square, so browsers will squeeze or crop it.')
    await waitFor(async () => expect(await iconOf()).not.toBeNull())

    await userEvent.click(within(section).getByRole('button', { name: 'Replace the icon' }))
    dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: `square-${tag}.png` }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use as the site icon' }))
    await within(section).findByText(`square-${tag}.png`)
    expect(htmlOf(within(section).queryByText(/isn’t square/))).toBeNull()
    expect(htmlOf(within(section).queryByText(/smaller than 180/))).toBeNull()

    // Every page names it, for every theme.
    const page = (await (await server.request('/api/site/page?path=%2F')).json()) as {
      head: { kind: string; rel?: string; href?: string; type?: string }[]
    }
    const icon = page.head.find((tag) => tag.kind === 'link' && tag.rel === 'icon')
    expect(icon?.type).toBe('image/png')
    expect(icon?.href).toContain(`square-${tag}`)
    expect(page.head.some((tag) => tag.rel === 'apple-touch-icon')).toBe(true)
    const favicon = await server.request('/favicon.ico')
    expect(favicon.status).toBe(302)
    expect(favicon.headers.get('location')).toBe(icon?.href ?? 'missing')

    await userEvent.click(within(section).getByRole('button', { name: 'Remove the icon' }))
    await within(section).findByText('No icon: browsers show their own.')
    expect(await iconOf()).toBeNull()
    expect((await server.request('/favicon.ico')).status).toBe(204)
  }, 60_000)
})

describe('the site’s own fonts, under Theme', () => {
  const setting = async (key: string) => {
    const response = await server.request(`/api/settings/${key}`, {
      headers: { cookie: cookies.super_admin },
    })
    return ((await response.json()) as { value: unknown }).value
  }

  test('a font is uploaded, named, chosen for headings, and pages read right to left', async () => {
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?panel=fonts')
    await screen.findByText(/None yet\. Upload a WOFF2/)
    const woff2 = new File(
      [new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0, 0, 0, 0, 0])],
      'brand-bold.woff2',
    )
    await userEvent.upload(screen.getByLabelText('Font file'), woff2)
    // A name to start from, taken from the file's.
    expect((screen.getByLabelText('Font name') as HTMLInputElement).value).toBe('brand')
    await userEvent.clear(screen.getByLabelText('Font name'))
    await userEvent.type(screen.getByLabelText('Font name'), 'Brand Sans')
    await userEvent.selectOptions(screen.getByLabelText('Weight'), '700')
    await userEvent.click(screen.getByRole('button', { name: 'Upload the font' }))
    await screen.findByText('Added Brand Sans Bold.')
    const fonts = (await setting('theme.fonts')) as {
      families: { id: string; name: string; faces: { weight: number }[] }[]
    }
    expect(fonts.families).toMatchObject([
      { id: 'brand-sans', name: 'Brand Sans', faces: [{ weight: 700, style: 'normal' }] },
    ])

    // A file that isn't a font is refused, and nothing is added, even when the chooser's filter is
    // set aside, as people can.
    await userEvent
      .setup({ applyAccept: false })
      .upload(
        screen.getByLabelText('Font file'),
        new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'notes.pdf'),
      )
    await userEvent.click(screen.getByRole('button', { name: 'Upload the font' }))
    await screen.findByText('That file isn’t a font. Use a WOFF2, WOFF, TTF or OTF file.')

    await userEvent.selectOptions(screen.getByLabelText('Headings font'), 'brand-sans')
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }))
    await userEvent.click(screen.getByRole('button', { name: 'Direction' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Right to left' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting('theme.active')).toMatchObject({
      options: { headingFont: 'brand-sans', direction: 'rtl' },
    })

    // Removing the last file of a family takes it away, and the look stops using it.
    await userEvent.click(screen.getByRole('tab', { name: 'Styles' }))
    await userEvent.click(screen.getByRole('button', { name: 'Fonts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Brand Sans Bold' }))
    await waitFor(async () =>
      expect(((await setting('theme.fonts')) as { families: unknown[] }).families).toEqual([]),
    )
    await screen.findByText('Not saved yet')
  }, 60_000)
})
