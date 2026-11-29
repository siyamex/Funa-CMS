import { describe, expect, test } from 'bun:test'
import {
  astDocSchema,
  autoloadSettingsKeys,
  can,
  canDeletePost,
  canEditPost,
  canPublishPost,
  canReadPost,
  capabilities,
  dateTimeSchema,
  emptyAstDoc,
  isSafeUrl,
  MAX_AST_DEPTH,
  MAX_SLUG_LENGTH,
  navMenusSchema,
  newId,
  parseSetting,
  postCreateSchema,
  postUpdateSchema,
  revisionInputSchema,
  type roles,
  settingsDefaults,
  settingsKeySchema,
  settingsSchemas,
  slugify,
  slugSchema,
} from '../src'

const doc = emptyAstDoc()

describe('slugs', () => {
  test.each(['hello-world', 'مرحبا-بالعالم', 'বাংলা-লেখা', 'שלום', '日本語', 'हिन्दी', '2026-recap'])(
    'accepts %s',
    (slug) => expect(slugSchema.safeParse(slug).success).toBe(true),
  )

  test.each(['', 'Hello', 'a--b', '-a', 'a-', 'a b', 'a/b', '../etc', 'a_b'])(
    'rejects "%s"',
    (slug) => {
      expect(slugSchema.safeParse(slug).success).toBe(false)
    },
  )

  test('rejects text that is not NFC normalized', () => {
    expect(slugSchema.safeParse('café').success).toBe(false)
    expect(slugSchema.safeParse('café').success).toBe(true)
  })

  test('slugify output always satisfies the schema', () => {
    for (const title of [
      'Hello, World!',
      '  مرحبا  بالعالم ',
      'C++ & Rust',
      'café au lait',
      '🚀 launch day',
    ]) {
      const slug = slugify(title)
      expect(slug.length).toBeGreaterThan(0)
      expect(slugSchema.safeParse(slug).success).toBe(true)
    }
  })

  test('slugify never splits a surrogate pair at the length limit', () => {
    // U+20BB7 is a letter outside the BMP, so it takes two UTF-16 units. The leading "a" makes the
    // limit fall in the middle of a pair.
    const slug = slugify(`a${'\u{20BB7}'.repeat(150)}`)
    expect(/\p{Surrogate}/u.test(slug)).toBe(false)
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH)
    expect(slugSchema.safeParse(slug).success).toBe(true)
  })

  test('slugify returns empty for unusable input, and caps long input without a trailing hyphen', () => {
    expect(slugify('!!! ???')).toBe('')
    const long = slugify(`${'a'.repeat(MAX_SLUG_LENGTH - 1)} ${'b'.repeat(50)}`)
    expect(long.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH)
    expect(long.endsWith('-')).toBe(false)
    expect(slugSchema.safeParse(long).success).toBe(true)
  })
})

describe('isSafeUrl', () => {
  test.each([
    'https://a.io',
    'http://a.io',
    'mailto:a@b.io',
    'tel:+1555',
    '/about',
    '#top',
    'a/b',
    '?q=1',
  ])('allows %s', (url) => expect(isSafeUrl(url)).toBe(true))

  test.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    '\u0001javascript:x',
  ])('blocks %j', (url) => expect(isSafeUrl(url)).toBe(false))
})

describe('dateTimeSchema', () => {
  test('rejects null rather than coercing it to the epoch', () => {
    expect(dateTimeSchema.safeParse(null).success).toBe(false)
  })

  test('parses offset timestamps to an instant', () => {
    expect(dateTimeSchema.parse('2026-01-01T06:00:00+06:00').toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    )
  })
})

describe('astDocSchema', () => {
  test('accepts a real TipTap document', () => {
    const parsed = astDocSchema.safeParse({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph' },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: '/a' } }] },
          ],
        },
        { type: 'seo:callout', attrs: { tone: 'info' } },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  test.each([
    ['raw HTML string', '<p>hi</p>'],
    ['null', null],
    ['wrong root', { type: 'paragraph', content: [] }],
    ['missing content', { type: 'doc' }],
    ['unknown key on the root', { type: 'doc', content: [], html: '<p>' }],
    ['unknown key on a node', { type: 'doc', content: [{ type: 'paragraph', html: '<b>' }] }],
    ['empty text node', { type: 'doc', content: [{ type: 'text', text: '' }] }],
    ['text on a non-text node', { type: 'doc', content: [{ type: 'paragraph', text: 'x' }] }],
    [
      'text node with children',
      { type: 'doc', content: [{ type: 'text', text: 'x', content: [] }] },
    ],
    ['markup in a type name', { type: 'doc', content: [{ type: '<script>' }] }],
  ])('rejects %s', (_label, input) => {
    expect(astDocSchema.safeParse(input).success).toBe(false)
  })

  const nested = (depth: number) => {
    let node: Record<string, unknown> = { type: 'paragraph' }
    for (let i = 0; i < depth; i += 1) node = { type: 'blockquote', content: [node] }
    return { type: 'doc', content: [node] }
  }

  test('accepts documents at the depth limit', () => {
    expect(astDocSchema.safeParse(nested(MAX_AST_DEPTH - 2)).success).toBe(true)
  })

  test('rejects pathological nesting with an issue, not a stack overflow', () => {
    const result = astDocSchema.safeParse(nested(200_000))
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toContain('depth')
  })

  test('pathological nesting inside attrs is rejected too', () => {
    let deep: unknown = 1
    for (let i = 0; i < 200_000; i += 1) deep = i % 2 ? { a: deep } : [deep]
    const attrs = { type: 'doc', content: [{ type: 'paragraph', attrs: { deep } }] }
    const marks = {
      type: 'doc',
      content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { deep } }] }],
    }
    for (const input of [attrs, marks]) {
      const result = astDocSchema.safeParse(input)
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.message).toContain('depth')
    }
  })

  test('rejects documents with too many nodes', () => {
    const content = Array.from({ length: 100_001 }, () => ({ type: 'hardBreak' }))
    expect(astDocSchema.safeParse({ type: 'doc', content }).success).toBe(false)
  })
})

describe('post schemas', () => {
  const base = { type: 'post', slug: 'hello', title: 'Hello', contentAst: doc }

  test('applies defaults', () => {
    const post = postCreateSchema.parse(base)
    expect(post.status).toBe('draft')
    expect(post.publishedAt).toBeNull()
    expect(post.meta).toEqual({})
  })

  test.each(['published', 'scheduled'])('%s requires publishedAt', (status) => {
    expect(postCreateSchema.safeParse({ ...base, status }).success).toBe(false)
    expect(
      postCreateSchema.safeParse({ ...base, status, publishedAt: '2026-01-01T00:00:00Z' }).success,
    ).toBe(true)
  })

  test('rejects raw HTML content and unknown fields', () => {
    expect(postCreateSchema.safeParse({ ...base, contentAst: '<p>x</p>' }).success).toBe(false)
    expect(postCreateSchema.safeParse({ ...base, contentHtml: '<p>x</p>' }).success).toBe(false)
    expect(postCreateSchema.safeParse({ ...base, authorId: newId() }).success).toBe(false)
  })

  test('meta keeps plugin keys but validates seo', () => {
    const post = postCreateSchema.parse({ ...base, meta: { seo: { noIndex: true }, price: 10 } })
    expect(post.meta).toEqual({ seo: { noIndex: true }, price: 10 })
    const unsafe = { ...base, meta: { seo: { canonicalUrl: 'javascript:alert(1)' } } }
    expect(postCreateSchema.safeParse(unsafe).success).toBe(false)
  })

  test('updates need a version and cannot change the post type', () => {
    expect(postUpdateSchema.safeParse({ title: 'x' }).success).toBe(false)
    expect(postUpdateSchema.safeParse({ title: 'x', version: 2 }).success).toBe(true)
    expect(postUpdateSchema.safeParse({ type: 'page', version: 2 }).success).toBe(false)
    expect(postUpdateSchema.safeParse({ status: 'published', version: 2 }).success).toBe(false)
  })
})

describe('revisionInputSchema', () => {
  const base = { version: 1, title: 't', excerpt: null }

  test('snapshots need an AST, and diffs need a patch', () => {
    expect(
      revisionInputSchema.safeParse({ ...base, kind: 'snapshot', contentAst: doc }).success,
    ).toBe(true)
    expect(revisionInputSchema.safeParse({ ...base, kind: 'snapshot' }).success).toBe(false)
    expect(
      revisionInputSchema.safeParse({
        ...base,
        kind: 'diff',
        contentPatch: [{ op: 'replace', path: '/content/0/text', value: 'x' }],
      }).success,
    ).toBe(true)
    expect(revisionInputSchema.safeParse({ ...base, kind: 'diff' }).success).toBe(false)
    expect(
      revisionInputSchema.safeParse({ ...base, kind: 'diff', contentAst: doc, contentPatch: [] })
        .success,
    ).toBe(false)
  })

  test('rejects malformed patch operations', () => {
    for (const op of [
      { op: 'nope', path: '/a' },
      { op: 'add', path: 'no-slash', value: 1 },
      { op: 'move', path: '/a' },
    ]) {
      expect(
        revisionInputSchema.safeParse({ ...base, kind: 'diff', contentPatch: [op] }).success,
      ).toBe(false)
    }
  })
})

describe('settings', () => {
  test('defaults satisfy their own schemas', () => {
    for (const key of Object.keys(settingsSchemas) as (keyof typeof settingsSchemas)[]) {
      expect(() => parseSetting(key, settingsDefaults[key])).not.toThrow()
    }
    expect(autoloadSettingsKeys.length).toBeGreaterThan(0)
  })

  test('keys must be namespaced', () => {
    expect(settingsKeySchema.safeParse('plugin.seo.options').success).toBe(true)
    expect(settingsKeySchema.safeParse('plain').success).toBe(false)
    expect(settingsKeySchema.safeParse('Upper.case').success).toBe(false)
  })

  const item = (children: unknown[] = [], url = '/a') => ({
    id: 'i',
    label: 'Item',
    target: { kind: 'url', url },
    openInNewTab: false,
    children,
  })

  test('menus reject unsafe URLs and excessive nesting', () => {
    expect(navMenusSchema.safeParse({ primary: [item()] }).success).toBe(true)
    expect(navMenusSchema.safeParse({ primary: [item([], 'javascript:alert(1)')] }).success).toBe(
      false,
    )
    let deep = item()
    for (let i = 0; i < 8; i += 1) deep = item([deep])
    expect(navMenusSchema.safeParse({ primary: [deep] }).success).toBe(false)
  })

  test('the site URL must be http or https', () => {
    const general = { ...settingsDefaults['site.general'], url: 'javascript:alert(1)' }
    expect(settingsSchemas['site.general'].safeParse(general).success).toBe(false)
  })
})

describe('rbac', () => {
  const me = 'me'
  const actor = (role: (typeof roles)[number]) => ({ id: me, role })
  const own = (status: 'draft' | 'published' | 'scheduled' | 'archived') => ({
    authorId: me,
    status,
  })
  const other = (status: 'draft' | 'published' | 'scheduled' | 'archived') => ({
    authorId: 'x',
    status,
  })

  test('super admin has every capability and subscriber has none', () => {
    for (const capability of capabilities) {
      expect(can('super_admin', capability)).toBe(true)
      expect(can('subscriber', capability)).toBe(false)
    }
  })

  test('editors do not hold site-administration capabilities', () => {
    for (const capability of [
      'settings.manage',
      'plugin.manage',
      'theme.manage',
      'user.manage',
      'import.run',
    ] as const) {
      expect(can('editor', capability)).toBe(false)
    }
  })

  test('contributors keep their own posts while under review, but can’t publish them', () => {
    const contributor = actor('contributor')
    const pending = { authorId: me, status: 'pending' as const }
    expect(canEditPost(contributor, pending)).toBe(true)
    expect(canDeletePost(contributor, pending)).toBe(true)
    expect(canPublishPost(contributor, pending)).toBe(false)
    expect(canEditPost(contributor, { authorId: 'x', status: 'pending' })).toBe(false)
    expect(canPublishPost(actor('editor'), { authorId: 'x', status: 'pending' })).toBe(true)
    expect(canReadPost(actor('subscriber'), { authorId: 'x', status: 'pending' })).toBe(false)
  })

  test('contributors only touch their own drafts and can never publish', () => {
    const contributor = actor('contributor')
    expect(canEditPost(contributor, own('draft'))).toBe(true)
    expect(canEditPost(contributor, own('published'))).toBe(false)
    expect(canEditPost(contributor, own('scheduled'))).toBe(false)
    expect(canEditPost(contributor, other('draft'))).toBe(false)
    expect(canDeletePost(contributor, own('draft'))).toBe(true)
    expect(canDeletePost(contributor, own('published'))).toBe(false)
    expect(canPublishPost(contributor, own('draft'))).toBe(false)
  })

  test("authors publish their own work but not a colleague's", () => {
    const author = actor('author')
    expect(canPublishPost(author, own('draft'))).toBe(true)
    expect(canPublishPost(author, other('draft'))).toBe(false)
    expect(canEditPost(author, own('published'))).toBe(true)
    expect(canEditPost(author, other('published'))).toBe(false)
  })

  test("editors manage anyone's posts", () => {
    const editor = actor('editor')
    expect(canEditPost(editor, other('published'))).toBe(true)
    expect(canDeletePost(editor, other('draft'))).toBe(true)
    expect(canPublishPost(editor, other('draft'))).toBe(true)
  })

  test('drafts are private to the author and to editors', () => {
    expect(canReadPost(actor('subscriber'), other('published'))).toBe(true)
    expect(canReadPost(actor('subscriber'), other('draft'))).toBe(false)
    expect(canReadPost(actor('author'), other('scheduled'))).toBe(false)
    expect(canReadPost(actor('author'), own('draft'))).toBe(true)
    expect(canReadPost(actor('editor'), other('draft'))).toBe(true)
  })
})
