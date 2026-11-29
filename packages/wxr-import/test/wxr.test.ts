import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readWxr, WxrError, type WxrItem, type WxrRecord, wxrDate } from '../src'

const fixture = readFileSync(join(import.meta.dir, 'fixtures', 'export.xml'), 'utf8')

async function all(source: Parameters<typeof readWxr>[0]): Promise<WxrRecord[]> {
  const records: WxrRecord[] = []
  for await (const record of readWxr(source)) records.push(record)
  return records
}

const items = (records: WxrRecord[]) =>
  records
    .filter((record): record is { kind: 'item'; item: WxrItem } => record.kind === 'item')
    .map((record) => record.item)

describe('reading an export', () => {
  test('the site comes first, then authors, terms and items in file order', async () => {
    const records = await all(fixture)
    expect(records.map((record) => record.kind)).toEqual([
      'site',
      'author',
      'author',
      'term',
      'term',
      'term',
      'term',
      'term',
      'item',
      'item',
      'item',
      'item',
      'item',
      'item',
    ])
    expect(records[0]).toEqual({
      kind: 'site',
      site: {
        title: 'Field Notes',
        link: 'https://old.example.com',
        description: 'Small things, written down',
        language: 'en-US',
        baseSiteUrl: 'https://old.example.com',
        baseBlogUrl: 'https://old.example.com',
        wxrVersion: '1.2',
      },
    })
  })

  test('authors and every kind of term, with parents by slug', async () => {
    const records = await all(fixture)
    expect(records.filter((record) => record.kind === 'author')).toEqual([
      {
        kind: 'author',
        author: {
          id: 1,
          login: 'admin',
          email: 'admin@old.example.com',
          displayName: 'Site Admin',
          firstName: 'Ada',
          lastName: 'Lovelace',
        },
      },
      {
        kind: 'author',
        author: {
          id: 2,
          login: 'jo',
          email: 'jo@old.example.com',
          displayName: 'Jo Writer',
          firstName: '',
          lastName: '',
        },
      },
    ])
    const terms = records.flatMap((record) => (record.kind === 'term' ? [record.term] : []))
    expect(terms).toEqual([
      {
        id: 3,
        taxonomy: 'category',
        slug: 'travel',
        name: 'Travel & Trips',
        description: 'Going places',
        parentSlug: null,
      },
      {
        id: 4,
        taxonomy: 'category',
        slug: 'ferries',
        name: 'Ferries',
        description: '',
        parentSlug: 'travel',
      },
      {
        id: 5,
        taxonomy: 'post_tag',
        slug: 'boats',
        name: 'Boats',
        description: '',
        parentSlug: null,
      },
      {
        id: 6,
        taxonomy: 'nav_menu',
        slug: 'main',
        name: 'Main',
        description: '',
        parentSlug: null,
      },
      { id: 7, taxonomy: 'genre', slug: 'jazz', name: 'Jazz', description: '', parentSlug: null },
    ])
  })

  test('a post with its content, dates, terms, meta and comments', async () => {
    const [post] = items(await all(fixture))
    expect(post).toMatchObject({
      id: 21,
      title: 'Crossing the strait',
      creator: 'jo',
      excerpt: 'Boats, mostly.',
      date: '2025-03-15 11:30:00',
      dateGmt: new Date('2025-03-15T10:30:00Z'),
      modifiedGmt: new Date('2025-03-16T08:00:00Z'),
      commentStatus: 'open',
      name: 'crossing-the-strait',
      status: 'publish',
      parentId: null,
      type: 'post',
      sticky: true,
      attachmentUrl: null,
      terms: [
        { taxonomy: 'category', slug: 'ferries', name: 'Ferries' },
        { taxonomy: 'post_tag', slug: 'boats', name: 'Boats' },
        { taxonomy: 'genre', slug: 'jazz', name: 'Jazz' },
      ],
      meta: { _thumbnail_id: ['10'], _edit_last: ['2'] },
    })
    // The old site splits `]]>` across two CDATA sections; the text comes back whole.
    expect(post?.content).toContain('<code>]]></code>')
    expect(
      post?.comments.map((comment) => [
        comment.id,
        comment.parentId,
        comment.approved,
        comment.type,
      ]),
    ).toEqual([
      [31, null, '1', 'comment'],
      [32, 31, '1', 'comment'],
      [33, null, 'spam', 'comment'],
      [34, null, '1', 'pingback'],
    ])
    expect(post?.comments[0]).toMatchObject({
      author: 'Grace',
      authorEmail: 'grace@example.com',
      authorUrl: 'https://grace.example',
      authorIp: '203.0.113.5',
      dateGmt: new Date('2025-03-15T11:00:00Z'),
      content: 'Lovely <em>photos</em>.\n\nThanks!',
      userId: null,
      meta: { akismet_result: ['false'] },
    })
    expect(post?.comments[1]?.userId).toBe(2)
  })

  test('a draft has no UTC date; pages, attachments and menu items come through too', async () => {
    const [, draft, about, child, attachment, menuItem] = items(await all(fixture))
    expect(draft).toMatchObject({
      id: 22,
      status: 'draft',
      dateGmt: null,
      name: '',
      commentStatus: 'closed',
    })
    expect(about).toMatchObject({ id: 2, type: 'page', parentId: null, menuOrder: 1 })
    expect(child).toMatchObject({
      id: 3,
      type: 'page',
      parentId: 2,
      name: '%d8%b3%d9%84%d8%a7%d9%85',
      title: 'سلام',
    })
    expect(attachment).toMatchObject({
      id: 10,
      type: 'attachment',
      status: 'inherit',
      parentId: 21,
      attachmentUrl: 'https://old.example.com/wp-content/uploads/2025/03/harbour.jpg',
      meta: { _wp_attachment_image_alt: ['The harbour'] },
    })
    expect(menuItem).toMatchObject({
      type: 'nav_menu_item',
      menuOrder: 1,
      terms: [{ taxonomy: 'nav_menu', slug: 'main', name: 'Main' }],
      meta: {
        _menu_item_type: ['post_type'],
        _menu_item_object_id: ['2'],
        _menu_item_object: ['page'],
      },
    })
  })

  test('a byte stream in awkward pieces reads the same as the whole file', async () => {
    const bytes = new TextEncoder().encode(fixture)
    // Seven-byte pieces split multi-byte characters, such as the Arabic title, down the middle.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7))
        controller.close()
      },
    })
    expect(await all(stream)).toEqual(await all(fixture))
  })

  test('records are handed over as the file is read, not after it', async () => {
    const half = fixture.indexOf('<item>', fixture.indexOf('<item>') + 1)
    let releaseRest = () => {}
    const restArrived = new Promise<void>((resolve) => {
      releaseRest = resolve
    })
    // If records only came at the end, nothing would release the rest; this does, and says so.
    let releasedBy: 'record' | 'timer' | null = null
    const timer = setTimeout(() => {
      releasedBy ??= 'timer'
      releaseRest()
    }, 2000)
    async function* pieces() {
      yield fixture.slice(0, half)
      await restArrived
      yield fixture.slice(half)
    }
    const reader = readWxr(pieces())
    const seen: string[] = []
    for (;;) {
      const next = await reader.next()
      if (next.done) break
      seen.push(next.value.kind === 'item' ? `item ${next.value.item.id}` : next.value.kind)
      // The first post closes before the second piece is even sent.
      if (next.value.kind === 'item') {
        releasedBy ??= 'record'
        releaseRest()
      }
    }
    clearTimeout(timer)
    expect(releasedBy).toBe('record')
    expect(seen.slice(0, 9)).toEqual([
      'site',
      'author',
      'author',
      'term',
      'term',
      'term',
      'term',
      'term',
      'item 21',
    ])
  })

  test('older exports, with another version of the export namespace or other prefixes, read the same', async () => {
    const older = fixture
      .replaceAll('http://example.org/export/1.2/', 'http://example.org/export/1.1/')
      .replaceAll('xmlns:wp=', 'xmlns:wpx=')
      .replace(/<(\/?)wp:/g, '<$1wpx:')
    const records = await all(older)
    expect(records.map((record) => record.kind)).toEqual(
      (await all(fixture)).map((record) => record.kind),
    )
    expect(items(records)[0]?.comments.length).toBe(4)
  })

  test('a file that isn’t a WXR export, or isn’t well-formed, says so', async () => {
    await expect(
      all(
        '<rss version="2.0"><channel><title>x</title><item><title>y</title></item></channel></rss>',
      ),
    ).rejects.toThrow(WxrError)
    await expect(all(fixture.replace('</channel>', ''))).rejects.toThrow('well-formed')
    await expect(all(fixture.slice(0, 2000))).rejects.toThrow(WxrError)
  })
})

describe('export dates', () => {
  test('are UTC; the empty date and impossible ones are null', () => {
    expect(wxrDate('2025-03-15 10:30:00')).toEqual(new Date('2025-03-15T10:30:00Z'))
    expect(wxrDate('0000-00-00 00:00:00')).toBeNull()
    expect(wxrDate('2025-02-30 00:00:00')).toBeNull()
    expect(wxrDate('yesterday')).toBeNull()
  })
})
