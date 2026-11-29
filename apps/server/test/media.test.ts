import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HookAbortError } from '@funa-cms/core-sdk'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { newId, type Role } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import type { ImageProcessor } from '../src/media/images'
import { createSharpProcessor } from '../src/media/sharp'
import type { MediaStorage } from '../src/media/storage'
import { createLocalStorage } from '../src/media/storage-local'
import { MAX_IMAGE_PIXELS } from '../src/services/media'
import { startTestServer, type TestServer } from './helpers'

type Json = Record<string, unknown>
interface MediaJson {
  id: string
  filename: string
  mimeType: string
  kind: string
  size: number
  width: number | null
  height: number | null
  altText: string | null
  caption: string | null
  url: string
  variants: { format: string; width: number; height: number; size: number; url: string }[]
  uploadedBy: string | null
}

const BASE = 'http://localhost:3000'
const MEDIA_PREFIX = `${BASE}/media/`

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

const text = (value: string) => new TextEncoder().encode(value)
const u32 = (value: number) => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
]

const canvas = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#c63' } })

/** Stored 900 by 450, flagged to display upright as 450 by 900. */
const sidewaysJpeg = async () =>
  new Uint8Array(await canvas(900, 450).jpeg().withMetadata({ orientation: 6 }).toBuffer())

/** A valid PNG header claiming enormous dimensions, with almost no data behind it. */
function pixelBombPng(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: number[]) => {
    const body = new Uint8Array([...text(type), ...data])
    return [...u32(data.length), ...body, ...u32(Bun.hash.crc32(body))]
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  return new Uint8Array([
    ...signature,
    ...chunk('IHDR', [...u32(width), ...u32(height), 8, 2, 0, 0, 0]),
    ...chunk('IDAT', [0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
    ...chunk('IEND', []),
  ])
}

const keyOf = (url: string) => decodeURIComponent(url.slice(MEDIA_PREFIX.length))
const pathOf = (url: string) => url.slice(BASE.length)

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
}

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let dir: string
  let storage: MediaStorage
  let images: ImageProcessor
  const users = {} as Record<Role, { id: string; cookie: string }>

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of uploads '))
    storage = createLocalStorage(dir)
    images = createSharpProcessor({ maxPixels: MAX_IMAGE_PIXELS })
    server = await startTestServer(
      name,
      { MEDIA_MAX_UPLOAD_MB: '1' },
      { media: { storage, images } },
    )
    await server.setUp()
    for (const role of ['editor', 'author', 'contributor', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
    users.super_admin = {
      id: '',
      cookie: await server.signIn('ada@example.com', 'correct horse battery'),
    }
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await removeDir(dir)
  })

  const headersFor = (role: Role | 'anon', extra: Record<string, string> = {}) => ({
    ...(role === 'anon' ? {} : { cookie: users[role].cookie }),
    ...extra,
  })

  const upload = (
    role: Role | 'anon',
    file: { bytes: Uint8Array<ArrayBuffer>; name: string; type?: string },
    fields: Record<string, string> = {},
  ) => {
    const form = new FormData()
    form.append('file', new File([file.bytes], file.name, { type: file.type ?? 'image/jpeg' }))
    for (const [field, value] of Object.entries(fields)) form.append(field, value)
    return server.request('/api/media', { method: 'POST', headers: headersFor(role), body: form })
  }

  const uploaded = async (
    role: Role,
    file: { bytes: Uint8Array<ArrayBuffer>; name: string; type?: string },
    fields: Record<string, string> = {},
  ): Promise<MediaJson> => {
    const response = await upload(role, file, fields)
    if (response.status !== 201) throw new Error(`${response.status} ${await response.text()}`)
    return (await response.json()) as MediaJson
  }

  const pdf = () => ({ bytes: text(`%PDF-1.4\n% ${newId()}\n%%EOF`), name: 'Report.pdf' })

  const send = (method: string, path: string, role: Role | 'anon', body?: Json) =>
    server.request(path, {
      method,
      headers: headersFor(role, body ? { 'content-type': 'application/json' } : {}),
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  test('a site icon must be an image in the library, of a kind every browser shows', async () => {
    const icon = (mediaId: string | null) =>
      send('PUT', '/api/settings/site.icon', 'super_admin', { value: { mediaId } } as Json)
    const code = async (response: Response) =>
      ((await response.json()) as { error: { code: string } }).error.code
    const missing = await icon(newId())
    expect(missing.status).toBe(400)
    expect(await code(missing)).toBe('icon_not_found')
    const document = await uploaded('author', pdf())
    const notImage = await icon(document.id)
    expect(notImage.status).toBe(400)
    expect(await code(notImage)).toBe('icon_not_image')
    const picture = await uploaded('author', {
      bytes: new Uint8Array(await canvas(64, 64).png().toBuffer()),
      name: 'icon.png',
      type: 'image/png',
    })
    expect((await icon(picture.id)).status).toBe(200)
    // Only those who manage the site's settings choose it.
    const editor = await send('PUT', '/api/settings/site.icon', 'editor', {
      value: { mediaId: picture.id },
    } as Json)
    expect(editor.status).toBe(403)
    // Deleted, the site simply has none, and browsers asking are told so.
    expect((await send('DELETE', `/api/media/${picture.id}`, 'super_admin')).status).toBe(204)
    expect((await server.request('/favicon.ico')).status).toBe(204)
    expect((await icon(null)).status).toBe(200)
  })

  describe('uploading an image', () => {
    let item: MediaJson

    beforeAll(async () => {
      // The browser's claims are ignored: the bytes decide what this is.
      item = await uploaded(
        'author',
        { bytes: await sidewaysJpeg(), name: 'Summer Picnic.html', type: 'text/html' },
        { altText: 'A picnic', caption: 'Last July' },
      )
    }, 60_000)

    test('records the real type, upright dimensions and the text fields', () => {
      expect(item.mimeType).toBe('image/jpeg')
      expect(item.kind).toBe('image')
      expect([item.width, item.height]).toEqual([450, 900])
      expect(item.filename).toBe('Summer Picnic.html')
      expect(item.altText).toBe('A picnic')
      expect(item.caption).toBe('Last July')
      expect(item.uploadedBy).toBe(users.author.id)
      expect(item.url.startsWith(MEDIA_PREFIX)).toBe(true)
      expect(item.url.endsWith('/summer-picnic.jpg')).toBe(true)
    })

    test('makes WebP and AVIF copies at each width that fits, never enlarging', () => {
      const made = item.variants.map((variant) => [variant.format, variant.width, variant.height])
      expect(made).toEqual([
        ['webp', 320, 640],
        ['avif', 320, 640],
        ['webp', 450, 900],
        ['avif', 450, 900],
      ])
      for (const variant of item.variants) {
        expect(variant.size).toBeGreaterThan(0)
        expect(variant.url.startsWith(MEDIA_PREFIX)).toBe(true)
      }
    })

    test('stores a checksum and the storage location, which the API keeps private', async () => {
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db.select().from(schema.media).where(eq(schema.media.id, item.id))
      expect(row?.storageProvider).toBe('local')
      expect(row?.checksum).toMatch(/^[0-9a-f]{64}$/)
      expect(row?.storageKey).toBe(keyOf(item.url))
      expect(Object.keys(item)).not.toContain('storageKey')
      expect(Object.keys(item)).not.toContain('checksum')
    })

    test('serves the file with headers that let other sites show it but never run it', async () => {
      const response = await server.request(pathOf(item.url))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('image/jpeg')
      expect(Number(response.headers.get('content-length'))).toBe(item.size)
      expect(response.headers.get('cache-control')).toContain('immutable')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(response.headers.get('content-security-policy')).toContain('sandbox')
      expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
      expect(response.headers.get('accept-ranges')).toBe('bytes')
      expect(response.headers.get('etag')).toBeTruthy()
      const body = new Uint8Array(await response.arrayBuffer())
      expect(body.length).toBe(item.size)
      expect(body[0]).toBe(0xff)

      for (const variant of item.variants) {
        const copy = await server.request(pathOf(variant.url))
        expect(copy.status).toBe(200)
        expect(copy.headers.get('content-type')).toBe(`image/${variant.format}`)
        expect((await copy.arrayBuffer()).byteLength).toBe(variant.size)
      }
    })

    test('answers HEAD, ranges and revalidation as browsers and video players expect', async () => {
      const path = pathOf(item.url)
      const head = await server.request(path, { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(Number(head.headers.get('content-length'))).toBe(item.size)
      expect((await head.arrayBuffer()).byteLength).toBe(0)

      const partial = await server.request(path, { headers: { range: 'bytes=0-9' } })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe(`bytes 0-9/${item.size}`)
      expect((await partial.arrayBuffer()).byteLength).toBe(10)

      const tail = await server.request(path, { headers: { range: 'bytes=-4' } })
      const tailBytes = new Uint8Array(await tail.arrayBuffer())
      // A JPEG ends with its end-of-image marker.
      expect([...tailBytes.slice(2)]).toEqual([0xff, 0xd9])

      const beyond = await server.request(path, { headers: { range: `bytes=${item.size}-` } })
      expect(beyond.status).toBe(416)
      expect(beyond.headers.get('content-range')).toBe(`bytes */${item.size}`)

      const etag = head.headers.get('etag') ?? ''
      const unchanged = await server.request(path, { headers: { 'if-none-match': etag } })
      expect(unchanged.status).toBe(304)
      expect((await unchanged.arrayBuffer()).byteLength).toBe(0)

      // A range for an older copy of the file gets the whole current file instead.
      const stale = await server.request(path, {
        headers: { range: 'bytes=0-9', 'if-range': '"some-old-etag"' },
      })
      expect(stale.status).toBe(200)
      expect((await stale.arrayBuffer()).byteLength).toBe(item.size)
    })
  })

  describe('serving', () => {
    test('anything that is not a generated key is not found, traversal included', async () => {
      const id = newId()
      for (const path of [
        `/media/2026/11/${id}/missing.jpg`,
        `/media/2026/11/${id}/..%2F..%2F..%2Fpackage.json`,
        '/media/..%2Fpackage.json',
        '/media/%2e%2e/%2e%2e/package.json',
        `/media/2026/11/${id}/a.html`,
        `/media/2026/11/${id}/%E0%A4%A.jpg`,
        '/media/',
      ]) {
        const response = await server.request(path)
        expect({ path, status: response.status }).toEqual({ path, status: 404 })
      }
    })

    test('the original photo no longer says where it was taken, and still shows upright', async () => {
      const secret = 'Secret Street 12'
      const photo = new Uint8Array(
        await canvas(900, 450)
          .jpeg()
          .withExif({
            IFD0: { ImageDescription: secret },
            IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
          })
          .withMetadata({ orientation: 6 })
          .toBuffer(),
      )
      const item = await uploaded('author', { bytes: photo, name: 'garden.jpg' })
      const served = new Uint8Array(await (await server.request(pathOf(item.url))).arrayBuffer())
      const latin1 = new TextDecoder('latin1').decode(served)
      expect(latin1).not.toContain(secret)
      expect(latin1).not.toContain('GPS')
      expect(served.length).toBe(item.size)
      expect([item.width, item.height]).toEqual([450, 900])
      const decoded = await sharp(served).metadata()
      expect([decoded.autoOrient.width, decoded.autoOrient.height]).toEqual([450, 900])
    })

    test('a PDF is not sandboxed, because Chrome would refuse to display it', async () => {
      const item = await uploaded('author', pdf())
      expect(item.kind).toBe('document')
      expect(item.width).toBeNull()
      expect(item.variants).toEqual([])
      const response = await server.request(pathOf(item.url))
      expect(response.headers.get('content-type')).toBe('application/pdf')
      expect(response.headers.get('content-security-policy')).not.toContain('sandbox')
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
    })

    test('names in any script become working URLs', async () => {
      const item = await uploaded('author', {
        bytes: new Uint8Array(await canvas(40, 20).png().toBuffer()),
        name: 'عکس تابستان.png',
      })
      expect(item.url).toContain(encodeURIComponent('عکس-تابستان'))
      expect((await server.request(pathOf(item.url))).status).toBe(200)
      expect(item.filename).toBe('عکس تابستان.png')
    })
  })

  describe('what can be uploaded', () => {
    test('files that can carry script are refused, whatever they claim to be', async () => {
      const disguised = [
        {
          bytes: text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
          name: 'a.png',
          type: 'image/png',
        },
        {
          bytes: text('<!doctype html><script>alert(1)</script>'),
          name: 'a.jpg',
          type: 'image/jpeg',
        },
        { bytes: text('#!/bin/sh\nrm -rf /'), name: 'a.mp4', type: 'video/mp4' },
      ]
      for (const file of disguised) {
        const response = await upload('author', file)
        expect(response.status).toBe(415)
        expect(await errorCode(response)).toBe('unsupported_media_type')
      }
    })

    test('an image with a valid header but damaged data is refused', async () => {
      const png = new Uint8Array(await canvas(40, 20).png().toBuffer())
      const damaged = png.slice(0, 30)
      const response = await upload('author', { bytes: damaged, name: 'broken.png' })
      expect(response.status).toBe(415)
      expect(await errorCode(response)).toBe('invalid_image')
    })

    test('an image claiming more pixels than allowed is refused before it is decoded', async () => {
      const response = await upload('author', {
        bytes: pixelBombPng(10_000, 10_000),
        name: 'bomb.png',
      })
      expect(response.status).toBe(413)
      expect(await errorCode(response)).toBe('image_too_large')
    })

    test('files over the configured size are refused', async () => {
      const big = new Uint8Array(1024 * 1024 + 1)
      big.set(text('%PDF-1.4\n'))
      const response = await upload('author', { bytes: big, name: 'big.pdf' })
      expect(response.status).toBe(413)
      expect(await errorCode(response)).toBe('file_too_large')

      // Far over the limit: refused by the body limit, before the form is read.
      const huge = new Uint8Array(3 * 1024 * 1024)
      huge.set(text('%PDF-1.4\n'))
      const refused = await upload('author', { bytes: huge, name: 'huge.pdf' })
      expect(refused.status).toBe(413)
      expect(await errorCode(refused)).toBe('body_too_large')
    })

    test('animated images are kept as they are, without copies that would freeze them', async () => {
      const gif = new Uint8Array(await canvas(400, 200).gif().toBuffer())
      const item = await uploaded('author', { bytes: gif, name: 'loop.gif' })
      expect(item.mimeType).toBe('image/gif')
      expect([item.width, item.height]).toEqual([400, 200])
      expect(item.variants).toEqual([])
    })

    test('the form must hold exactly one file and only the known fields', async () => {
      const one = { bytes: pdf().bytes, name: 'a.pdf' }
      const empty = await upload('author', { bytes: new Uint8Array(0), name: 'empty.pdf' })
      expect(await errorCode(empty)).toBe('empty_file')

      const form = (build: (data: FormData) => void) => {
        const data = new FormData()
        build(data)
        return server.request('/api/media', {
          method: 'POST',
          headers: headersFor('author'),
          body: data,
        })
      }
      const file = () => new File([one.bytes], one.name)
      expect(await errorCode(await form((data) => data.append('altText', 'x')))).toBe(
        'file_required',
      )
      expect(await errorCode(await form((data) => data.append('file', 'not a file')))).toBe(
        'file_required',
      )
      expect(
        await errorCode(
          await form((data) => {
            data.append('file', file())
            data.append('file', file())
          }),
        ),
      ).toBe('one_file_only')
      expect(
        await errorCode(
          await form((data) => {
            data.append('file', file())
            data.append('uploadedBy', users.editor.id)
          }),
        ),
      ).toBe('unknown_field')
      expect(
        await errorCode(
          await form((data) => {
            data.append('file', file())
            data.append('altText', 'bad\0text')
          }),
        ),
      ).toBe('invalid_request')

      const json = await send('POST', '/api/media', 'author', { file: 'x' })
      expect(json.status).toBe(415)
      expect(await errorCode(json)).toBe('expected_multipart')
    })
  })

  describe('permissions', () => {
    test('uploading needs the media.upload capability', async () => {
      expect((await upload('anon', pdf())).status).toBe(401)
      expect((await upload('subscriber', pdf())).status).toBe(403)
      expect((await upload('contributor', pdf())).status).toBe(403)
      expect((await upload('author', pdf())).status).toBe(201)
      expect((await upload('editor', pdf())).status).toBe(201)
    })

    test('the library is open to those who can add to it', async () => {
      expect((await send('GET', '/api/media', 'anon')).status).toBe(401)
      expect((await send('GET', '/api/media', 'subscriber')).status).toBe(403)
      expect((await send('GET', '/api/media', 'contributor')).status).toBe(403)
      expect((await send('GET', '/api/media', 'author')).status).toBe(200)
      const item = await uploaded('editor', pdf())
      expect((await send('GET', `/api/media/${item.id}`, 'author')).status).toBe(200)
      expect((await send('GET', `/api/media/${item.id}`, 'subscriber')).status).toBe(403)
      expect((await send('GET', `/api/media/${newId()}`, 'author')).status).toBe(404)
    })

    test('authors change and delete only their own uploads, editors anyone’s', async () => {
      const editors = await uploaded('editor', pdf())
      const authors = await uploaded('author', pdf())

      expect(
        (await send('PATCH', `/api/media/${editors.id}`, 'author', { altText: 'x' })).status,
      ).toBe(403)
      expect((await send('DELETE', `/api/media/${editors.id}`, 'author')).status).toBe(403)
      expect(
        (await send('PATCH', `/api/media/${authors.id}`, 'contributor', { altText: 'x' })).status,
      ).toBe(403)

      expect(
        (await send('PATCH', `/api/media/${authors.id}`, 'author', { altText: 'Mine' })).status,
      ).toBe(200)
      expect(
        (await send('PATCH', `/api/media/${authors.id}`, 'editor', { caption: 'Edited' })).status,
      ).toBe(200)
      expect((await send('DELETE', `/api/media/${editors.id}`, 'editor')).status).toBe(204)
      expect((await send('DELETE', `/api/media/${authors.id}`, 'author')).status).toBe(204)
    })
  })

  describe('the library', () => {
    test('filters by kind and uploader, and searches names and alt text', async () => {
      const tag = newId().slice(-8).toLowerCase()
      const image = await uploaded(
        'author',
        { bytes: new Uint8Array(await canvas(40, 20).png().toBuffer()), name: `beach-${tag}.png` },
        { altText: `Sunset ${tag}` },
      )
      const doc = await uploaded('editor', { ...pdf(), name: `minutes_${tag}.pdf` })

      const list = async (query: string, role: Role = 'author') => {
        const response = await send('GET', `/api/media?${query}`, role)
        expect(response.status).toBe(200)
        return ((await response.json()) as { items: MediaJson[] }).items.map((item) => item.id)
      }

      expect(await list(`search=${tag}`)).toEqual([doc.id, image.id])
      expect(await list(`search=${tag}&kind=image`)).toEqual([image.id])
      expect(await list(`search=${tag}&kind=document`)).toEqual([doc.id])
      expect(await list(`search=${tag}&uploadedBy=me`)).toEqual([image.id])
      expect(await list(`search=${tag}&uploadedBy=${users.editor.id}`)).toEqual([doc.id])
      expect(await list(`search=sunset%20${tag.toUpperCase()}`)).toEqual([image.id])
      // An underscore is a literal character, not a wildcard matching "beach-".
      expect(await list(`search=minutes_${tag}`)).toEqual([doc.id])
      expect(await list(`search=beach_${tag}`)).toEqual([])
      expect((await send('GET', '/api/media?kind=spreadsheet', 'author')).status).toBe(400)
    })

    test('pages through with a cursor, newest first, without repeats', async () => {
      const tag = newId().slice(-8).toLowerCase()
      const made: string[] = []
      for (let index = 0; index < 5; index += 1) {
        made.push((await uploaded('author', { ...pdf(), name: `page-${tag}-${index}.pdf` })).id)
      }
      const seen: string[] = []
      let cursor: string | null = null
      do {
        const query: string = `search=${tag}&limit=2${cursor ? `&cursor=${cursor}` : ''}`
        const response = await send('GET', `/api/media?${query}`, 'author')
        const page = (await response.json()) as { items: MediaJson[]; nextCursor: string | null }
        seen.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
      } while (cursor)
      expect(seen).toEqual([...made].reverse())
    })
  })

  describe('editing and deleting', () => {
    test('alt text and caption can be changed, and empty text clears them', async () => {
      const item = await uploaded('author', pdf(), { altText: 'Old', caption: 'Old caption' })
      const changed = await send('PATCH', `/api/media/${item.id}`, 'author', { altText: 'New' })
      expect(((await changed.json()) as MediaJson).altText).toBe('New')
      const cleared = await send('PATCH', `/api/media/${item.id}`, 'author', { caption: '' })
      const body = (await cleared.json()) as MediaJson
      expect(body.caption).toBeNull()
      expect(body.altText).toBe('New')
      const unknown = await send('PATCH', `/api/media/${item.id}`, 'author', { filename: 'x.exe' })
      expect(unknown.status).toBe(400)
      const nul = await send('PATCH', `/api/media/${item.id}`, 'author', { altText: 'a\0b' })
      expect(nul.status).toBe(400)
    })

    test('deleting removes the files and clears the image from posts using it', async () => {
      const image = await uploaded('author', {
        bytes: await sidewaysJpeg(),
        name: 'featured.jpg',
      })
      const created = await send('POST', '/api/posts', 'author', {
        type: 'post',
        slug: newId().toLowerCase(),
        title: 'With an image',
        contentAst: { type: 'doc', content: [] },
        featuredImageId: image.id,
      })
      expect(created.status).toBe(201)
      const post = (await created.json()) as { id: string }
      const keys = [image.url, ...image.variants.map((variant) => variant.url)].map(keyOf)
      for (const key of keys) expect(await storage.head(key)).not.toBeNull()

      expect((await send('DELETE', `/api/media/${image.id}`, 'author')).status).toBe(204)

      for (const key of keys) expect(await storage.head(key)).toBeNull()
      expect((await server.request(pathOf(image.url))).status).toBe(404)
      const { db, schema } = commonQueries(server.handle)
      const [row] = await db
        .select({ featuredImageId: schema.posts.featuredImageId })
        .from(schema.posts)
        .where(eq(schema.posts.id, post.id))
      expect(row?.featuredImageId).toBeNull()
      expect((await send('DELETE', `/api/media/${image.id}`, 'author')).status).toBe(404)
    })

    test('a document cannot be a featured image', async () => {
      const item = await uploaded('author', pdf())
      const created = await send('POST', '/api/posts', 'author', {
        type: 'post',
        slug: newId().toLowerCase(),
        title: 'x',
        contentAst: { type: 'doc', content: [] },
        featuredImageId: item.id,
      })
      expect(await errorCode(created)).toBe('featured_image_not_image')
    })
  })

  describe('plugin hooks', () => {
    test('a plugin can refuse an upload before anything is stored', async () => {
      const before = filesIn(dir).length
      const remove = server.runtime.hooks.addFilter('media:beforeUpload', (draft) => {
        if (!draft.altText) throw new HookAbortError('Images need a description')
        return draft
      })
      try {
        const refused = await upload('author', pdf())
        expect(refused.status).toBe(422)
        expect(((await refused.json()) as { error: { message: string } }).error.message).toBe(
          'Images need a description',
        )
        expect(filesIn(dir).length).toBe(before)
        expect((await upload('author', pdf(), { altText: 'Described' })).status).toBe(201)
      } finally {
        remove()
      }
    })

    test('a filter sees the real type and size, and may change the text fields', async () => {
      const seen: unknown[] = []
      const remove = server.runtime.hooks.addFilter('media:beforeUpload', (draft, context) => {
        seen.push({ mimeType: context.mimeType, width: context.width, actor: context.actor?.id })
        return { ...draft, filename: 'renamed.pdf', caption: 'Added by a plugin' }
      })
      try {
        const item = await uploaded('author', pdf())
        expect(item.filename).toBe('renamed.pdf')
        expect(item.caption).toBe('Added by a plugin')
        expect(item.url.endsWith('/renamed.pdf')).toBe(true)
        expect(seen).toEqual([{ mimeType: 'application/pdf', width: null, actor: users.author.id }])
      } finally {
        remove()
      }
    })

    test('events fire on upload and on delete', async () => {
      const events: string[] = []
      const removeUpload = server.runtime.hooks.addAction('media:onUpload', ({ media }) => {
        events.push(`upload:${media.id}`)
      })
      const removeDelete = server.runtime.hooks.addAction('media:onDelete', ({ media }) => {
        events.push(`delete:${media.id}`)
      })
      try {
        const item = await uploaded('author', pdf())
        await send('DELETE', `/api/media/${item.id}`, 'author')
        const deadline = Date.now() + 3000
        while (events.length < 2 && Date.now() < deadline) await Bun.sleep(5)
        expect(events).toEqual([`upload:${item.id}`, `delete:${item.id}`])
      } finally {
        removeUpload()
        removeDelete()
      }
    })
  })

  describe('when something fails partway', () => {
    const quietly = async <T>(work: () => Promise<T>) => {
      const original = console.error
      console.error = () => {}
      try {
        return await work()
      } finally {
        console.error = original
      }
    }

    test('a failed database write removes every file already stored', async () => {
      const before = filesIn(dir).sort()
      // Reports a provider the database's CHECK constraint refuses, so the insert fails after the
      // original and its copies are stored.
      const bytes = await sidewaysJpeg()
      server.runtime.media.storage = { ...storage, provider: 'ftp' as never }
      try {
        const response = await quietly(() => upload('author', { bytes, name: 'doomed.jpg' }))
        expect(response.status).toBe(500)
      } finally {
        server.runtime.media.storage = storage
      }
      expect(filesIn(dir).sort()).toEqual(before)
    })

    test('a failed storage write removes what was written before it', async () => {
      const before = filesIn(dir).sort()
      const bytes = await sidewaysJpeg()
      let puts = 0
      server.runtime.media.storage = {
        ...storage,
        async put(key, bytes, contentType) {
          puts += 1
          if (puts === 3) throw new Error('disk full')
          return storage.put(key, bytes, contentType)
        },
      }
      try {
        const response = await quietly(() => upload('author', { bytes, name: 'half.jpg' }))
        expect(response.status).toBe(500)
      } finally {
        server.runtime.media.storage = storage
      }
      expect(filesIn(dir).sort()).toEqual(before)
    })

    test('if resizing fails, the upload still succeeds, without copies or leftovers', async () => {
      let resizes = 0
      const bytes = await sidewaysJpeg()
      server.runtime.media.images = {
        info: (bytes, type) => images.info(bytes, type),
        async resize(bytes, options) {
          resizes += 1
          if (resizes === 3) throw new Error('encoder crashed')
          return images.resize(bytes, options)
        },
      }
      try {
        const before = filesIn(dir).length
        const item = await quietly(() => uploaded('author', { bytes, name: 'plain.jpg' }))
        expect(item.variants).toEqual([])
        expect([item.width, item.height]).toEqual([450, 900])
        expect(filesIn(dir).length).toBe(before + 1)
      } finally {
        server.runtime.media.images = images
      }
    })

    test('without an image processor, images upload unmeasured and unresized', async () => {
      server.runtime.media.images = null
      try {
        const item = await uploaded('author', { bytes: await sidewaysJpeg(), name: 'raw.jpg' })
        expect(item.kind).toBe('image')
        expect([item.width, item.height]).toEqual([null, null])
        expect(item.variants).toEqual([])
      } finally {
        server.runtime.media.images = images
      }
    })

    test('without storage, uploads are refused and nothing is served', async () => {
      const item = await uploaded('author', pdf())
      server.runtime.media.storage = null
      try {
        const response = await upload('author', pdf())
        expect(response.status).toBe(503)
        expect(await errorCode(response)).toBe('media_unavailable')
        expect((await server.request(pathOf(item.url))).status).toBe(404)
      } finally {
        server.runtime.media.storage = storage
      }
    })
  })

  describe('the media.images setting', () => {
    const setImages = (value: unknown) =>
      send('PUT', '/api/settings/media.images', 'super_admin', { value } as Json)

    test('controls the widths and formats made, and can turn resizing off', async () => {
      expect((await setImages({ widths: [200], formats: ['webp'], quality: 50 })).status).toBe(200)
      const narrow = await uploaded('author', { bytes: await sidewaysJpeg(), name: 'n.jpg' })
      expect(narrow.variants.map((v) => [v.format, v.width])).toEqual([['webp', 200]])

      expect((await setImages({ widths: [200], formats: [], quality: 50 })).status).toBe(200)
      const none = await uploaded('author', { bytes: await sidewaysJpeg(), name: 'o.jpg' })
      expect(none.variants).toEqual([])

      // Restores the defaults for any test that runs after this one.
      expect(
        (
          await setImages({
            widths: [320, 640, 1280, 1920],
            formats: ['webp', 'avif'],
            quality: 75,
          })
        ).status,
      ).toBe(200)
    })

    test('rejects values that would make no sense', async () => {
      for (const value of [
        { widths: [200, 200], formats: ['webp'], quality: 50 },
        { widths: [5], formats: ['webp'], quality: 50 },
        { widths: [200], formats: ['webp', 'webp'], quality: 50 },
        { widths: [200], formats: ['gif'], quality: 50 },
        { widths: [200], formats: ['webp'], quality: 0 },
        { widths: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n * 100), formats: ['webp'], quality: 50 },
      ]) {
        expect((await setImages(value)).status).toBe(400)
      }
      expect(
        (await send('PUT', '/api/settings/media.images', 'editor', { value: {} })).status,
      ).toBe(403)
    })
  })
})
