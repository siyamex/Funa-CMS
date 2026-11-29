import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeDir } from '@funa-cms/db/testing'
import {
  createMediaDownloader,
  type DownloaderOptions,
  filenameFromUrl,
  isPrivateAddress,
  MediaFetchError,
} from '../src/import/media-download'
import { createUploadsFolderFetcher } from '../src/import/uploads-folder'

type Handler = (url: URL) => Response | Promise<Response>

/** A downloader whose web is `handler`, recording every address it asked for. */
function downloader(handler: Handler, options: Partial<DownloaderOptions> = {}) {
  const asked: string[] = []
  const download = createMediaDownloader({
    maxBytes: 1000,
    ownHosts: ['old.example.com', 'localhost:8080'],
    fetch: async (input, init) => {
      asked.push(input.href)
      expect(init.redirect).toBe('manual')
      return handler(input)
    },
    ...options,
  })
  return { download, asked }
}

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise
    return null
  } catch (error) {
    expect(error).toBeInstanceOf(MediaFetchError)
    return (error as Error).message
  }
}

describe('downloading an old site’s files', () => {
  test('brings the bytes and the name from the address', async () => {
    const { download } = downloader(() => new Response(new Uint8Array([1, 2, 3])))
    const file = await download(
      'https://old.example.com/wp-content/uploads/2024/%D8%B5%D9%88%D8%B1%D8%A9.jpg',
    )
    expect([...file.bytes]).toEqual([1, 2, 3])
    expect(file.filename).toBe('صورة.jpg')
  })

  test('refuses private networks, except the exported site itself', async () => {
    const { download, asked } = downloader(() => new Response('ok'))
    for (const address of [
      'http://127.0.0.1/a.jpg',
      'http://10.1.2.3/a.jpg',
      'http://169.254.169.254/latest/meta-data',
      'http://192.168.0.5/a.jpg',
      'http://[::1]/a.jpg',
      'http://[fd00::1]/a.jpg',
      'http://[::ffff:10.0.0.1]/a.jpg',
      'http://intranet/a.jpg',
      'http://printer.local/a.jpg',
      'http://localhost/a.jpg',
    ]) {
      expect({ address, refused: await refusal(download(address)) }).toEqual({
        address,
        refused:
          'It’s on a private network, and only the exported site itself may be fetched from there.',
      })
    }
    expect(asked).toEqual([])
    // Someone moving from the old site on their own machine.
    await download('http://localhost:8080/wp-content/uploads/a.jpg')
    expect(asked).toEqual(['http://localhost:8080/wp-content/uploads/a.jpg'])
  })

  test('refuses names that lead to a private address', async () => {
    const { download, asked } = downloader(() => new Response('ok'), {
      lookup: async (host) => (host === 'sneaky.example' ? ['10.0.0.7'] : ['93.184.216.34']),
    })
    expect(await refusal(download('https://sneaky.example/a.jpg'))).toContain('private network')
    await download('https://cdn.example/a.jpg')
    expect(asked).toEqual(['https://cdn.example/a.jpg'])
  })

  test('checks every redirect, and stops after a few', async () => {
    const { download, asked } = downloader((url) =>
      url.pathname === '/moved'
        ? new Response(null, { status: 301, headers: { location: '/new/place.jpg' } })
        : url.pathname === '/inward'
          ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } })
          : url.pathname === '/loop'
            ? new Response(null, { status: 307, headers: { location: '/loop' } })
            : new Response('file'),
    )
    const file = await download('https://old.example.com/moved')
    expect(file.filename).toBe('place.jpg')
    expect(asked).toEqual([
      'https://old.example.com/moved',
      'https://old.example.com/new/place.jpg',
    ])
    expect(await refusal(download('https://cdn.example/inward'))).toContain('private network')
    expect(await refusal(download('https://cdn.example/loop'))).toBe(
      'The old site redirected it too many times.',
    )
  })

  test('stops reading at the upload size, whatever the site claims', async () => {
    const { download } = downloader((url) =>
      url.pathname === '/declared'
        ? new Response('x', { headers: { 'content-length': '5000' } })
        : new Response(
            new ReadableStream({
              // Ten times the limit, with no length declared, so only counting stops it.
              start(controller) {
                for (let chunk = 0; chunk < 34; chunk += 1) controller.enqueue(new Uint8Array(300))
                controller.close()
              },
            }),
          ),
    )
    expect(await refusal(download('https://old.example.com/declared'))).toContain('larger than')
    expect(await refusal(download('https://old.example.com/undeclared'))).toContain('larger than')
  })

  test('says why when the site fails, is slow or isn’t there', async () => {
    const statuses = downloader(() => new Response('gone', { status: 404 }))
    expect(await refusal(statuses.download('https://old.example.com/a.jpg'))).toBe(
      'The old site answered 404 for it.',
    )
    const slow = downloader(
      (url) =>
        new Promise<Response>((_resolve, reject) => {
          setTimeout(
            () => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
            5,
          )
          void url
        }),
    )
    expect(await refusal(slow.download('https://old.example.com/a.jpg'))).toContain('longer than')
    const down = downloader(() => {
      throw new TypeError('connection refused')
    })
    expect(await refusal(down.download('https://old.example.com/a.jpg'))).toContain(
      'couldn’t be reached',
    )
    expect(await refusal(down.download('ftp://old.example.com/a.jpg'))).toContain('Only http')
    expect(await refusal(down.download('https://user:pass@old.example.com/a.jpg'))).toContain(
      'user name or password',
    )
    expect(await refusal(down.download('not a url'))).toBe('Its address isn’t a valid URL.')
  })

  test('knows private addresses from public ones', () => {
    expect(isPrivateAddress('example.com')).toBe(false)
    expect(isPrivateAddress('93.184.216.34')).toBe(false)
    expect(isPrivateAddress('[2606:2800:220:1::1]')).toBe(false)
    expect(isPrivateAddress('172.16.0.1')).toBe(true)
    expect(isPrivateAddress('172.32.0.1')).toBe(false)
    expect(isPrivateAddress('100.64.0.1')).toBe(true)
    expect(isPrivateAddress('0.0.0.0')).toBe(true)
    expect(isPrivateAddress('[fe80::1]')).toBe(true)
    expect(isPrivateAddress(new URL('http://[::ffff:192.168.1.1]/').hostname)).toBe(true)
    expect(isPrivateAddress(new URL('http://[::ffff:8.8.8.8]/').hostname)).toBe(false)
    expect(filenameFromUrl('https://a.example/')).toBe('file')
    expect(filenameFromUrl('https://a.example/bad%E0%A4.jpg')).toBe('bad%E0%A4.jpg')
  })
})

describe('reading from a copy of the uploads folder', () => {
  let dir = ''
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of uploads copy '))
    await Bun.write(join(dir, '2024', '05', 'here.png'), new Uint8Array([9, 9]))
    await Bun.write(join(dir, 'big.pdf'), new Uint8Array(2000))
  })
  afterAll(() => removeDir(dir))

  const fallback = async (url: string) => {
    if (url.includes('fallback')) return { bytes: new Uint8Array([7]), filename: 'downloaded' }
    throw new MediaFetchError('not on the web either')
  }

  test('takes a file from the folder, and downloads only what it doesn’t have', async () => {
    const read = createUploadsFolderFetcher(dir, { maxBytes: 1000, fallback })
    const here = await read('https://old.example.com/wp-content/uploads/2024/05/here.png')
    expect([...here.bytes]).toEqual([9, 9])
    expect(here.filename).toBe('here.png')
    const elsewhere = await read('https://old.example.com/wp-content/uploads/fallback.png')
    expect(elsewhere.filename).toBe('downloaded')
    expect(await refusal(read('https://old.example.com/wp-content/uploads/big.pdf'))).toContain(
      'larger than',
    )
  })

  test('never reaches outside the folder', async () => {
    const read = createUploadsFolderFetcher(dir, { maxBytes: 1000, fallback })
    expect(
      await refusal(read('https://old.example.com/wp-content/uploads/..%2F..%2Fsecret.txt')),
    ).toBe('Its address points outside the uploads folder.')
  })
})
