import { describe, expect, test } from 'bun:test'
import type { MetaTag } from '@funa-cms/core-sdk'
import type { AstNode } from '@funa-cms/shared'
import { analyse } from '../src/analysis'
import { applySeo } from '../src/meta'
import { defaultSeoOptions, type SeoOptions, seoOptionsSchema } from '../src/options'

const head = (title: string, extra: MetaTag[] = []): MetaTag[] => [
  { kind: 'title', text: title },
  { kind: 'meta', attribute: 'property', key: 'og:site_name', content: 'Harbour Notes' },
  { kind: 'meta', attribute: 'name', key: 'twitter:card', content: 'summary' },
  ...extra,
]
const options = (changes: Partial<SeoOptions> = {}): SeoOptions => ({
  ...defaultSeoOptions,
  ...changes,
})
const page = (
  route: string,
  url = 'https://harbour.example/',
  post: { title: string; meta: Record<string, unknown> } | null = null,
) => ({
  route,
  url,
  post,
})
const find = (tags: MetaTag[], key: string) =>
  tags.find(
    (tag): tag is Extract<MetaTag, { kind: 'meta' }> => tag.kind === 'meta' && tag.key === key,
  )
const titleOf = (tags: MetaTag[]) => tags.find((tag) => tag.kind === 'title')

describe('the head of each page', () => {
  test('left alone with the settings a new site starts with', () => {
    const tags = head('Tide tables – Harbour Notes')
    expect(applySeo(tags, page('post'), options())).toEqual(tags)
  })

  test('titles follow the chosen style, but a post’s own title stays as written', () => {
    const tags = head('Tide tables – Harbour Notes')
    expect(titleOf(applySeo(tags, page('post'), options({ separator: '|' })))).toEqual({
      kind: 'title',
      text: 'Tide tables | Harbour Notes',
    })
    expect(
      titleOf(applySeo(tags, page('post'), options({ titleFormat: 'site-page', separator: '·' }))),
    ).toEqual({
      kind: 'title',
      text: 'Harbour Notes · Tide tables',
    })
    expect(titleOf(applySeo(tags, page('post'), options({ titleFormat: 'page' })))).toEqual({
      kind: 'title',
      text: 'Tide tables',
    })
    const own = page('post', 'https://harbour.example/tides', {
      title: 'Tides',
      meta: { seo: { title: 'All about tides' } },
    })
    const written = head('All about tides')
    expect(applySeo(written, own, options({ titleFormat: 'page' }))).toEqual(written)
    // The home page's title is the site's own, with no page to put first.
    expect(
      titleOf(applySeo(head('Harbour Notes'), page('home'), options({ separator: '|' }))),
    ).toEqual({
      kind: 'title',
      text: 'Harbour Notes',
    })
  })

  test('a sharing picture where there’s none, made absolute, and the X handle', () => {
    const tags = applySeo(
      head('A – Harbour Notes'),
      page('post', 'https://harbour.example/a'),
      options({ defaultImage: '/media/cover.jpg', twitterHandle: 'harbournotes' }),
    )
    expect(find(tags, 'og:image')?.content).toBe('https://harbour.example/media/cover.jpg')
    expect(find(tags, 'twitter:card')?.content).toBe('summary_large_image')
    expect(find(tags, 'twitter:site')?.content).toBe('@harbournotes')
    // A page with a picture of its own keeps it.
    const own = head('B – Harbour Notes', [
      {
        kind: 'meta',
        attribute: 'property',
        key: 'og:image',
        content: 'https://harbour.example/b.jpg',
      },
    ])
    const kept = applySeo(own, page('post'), options({ defaultImage: '/media/cover.jpg' }))
    expect(kept.filter((tag) => tag.kind === 'meta' && tag.key === 'og:image')).toHaveLength(1)
  })

  test('verification codes and who’s behind the site, on the home page only', () => {
    const settings = options({
      verification: { google: 'abc_123', bing: 'B1', yandex: '', pinterest: '' },
      identity: {
        kind: 'Organization',
        name: 'Harbour Trust',
        logo: '/media/logo.png',
        profiles: ['https://instagram.com/harbour'],
      },
    })
    const home = applySeo(head('Harbour Notes'), page('home'), settings)
    expect(find(home, 'google-site-verification')?.content).toBe('abc_123')
    expect(find(home, 'msvalidate.01')?.content).toBe('B1')
    expect(find(home, 'yandex-verification')).toBeUndefined()
    expect(home.find((tag) => tag.kind === 'jsonld')).toEqual({
      kind: 'jsonld',
      data: {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Harbour Trust',
        url: 'https://harbour.example/',
        logo: 'https://harbour.example/media/logo.png',
        sameAs: ['https://instagram.com/harbour'],
      },
    })
    const post = applySeo(head('A – Harbour Notes'), page('post'), settings)
    expect(find(post, 'google-site-verification')).toBeUndefined()
    expect(post.some((tag) => tag.kind === 'jsonld')).toBe(false)
  })

  test('lists are kept out of search results as chosen, and nothing already kept out loosens', () => {
    const all = options({ noindex: { search: true, authors: true, terms: true, paged: true } })
    expect(
      find(applySeo(head('x'), page('search', 'https://h.example/search?q=a'), all), 'robots')
        ?.content,
    ).toBe('noindex, follow')
    expect(find(applySeo(head('x'), page('author'), all), 'robots')?.content).toBe(
      'noindex, follow',
    )
    expect(find(applySeo(head('x'), page('term'), all), 'robots')?.content).toBe('noindex, follow')
    expect(
      find(applySeo(head('x'), page('home', 'https://h.example/page/2'), all), 'robots')?.content,
    ).toBe('noindex, follow')
    expect(
      find(applySeo(head('x'), page('post', 'https://h.example/page/2'), all), 'robots'),
    ).toBeUndefined()
    expect(find(applySeo(head('x'), page('author'), options()), 'robots')).toBeUndefined()
    const strict = head('x', [
      { kind: 'meta', attribute: 'name', key: 'robots', content: 'noindex, nofollow' },
    ])
    expect(
      applySeo(strict, page('search'), all).filter(
        (tag) => tag.kind === 'meta' && tag.key === 'robots',
      ),
    ).toEqual([{ kind: 'meta', attribute: 'name', key: 'robots', content: 'noindex, nofollow' }])
  })
})

describe('the settings', () => {
  test('fill in what’s missing, and refuse what can’t be written into a page', () => {
    expect(seoOptionsSchema.parse({ separator: '|' })).toEqual({
      ...defaultSeoOptions,
      separator: '|',
    })
    for (const bad of [
      { twitterHandle: 'not a handle!' },
      { defaultImage: 'javascript:alert(1)' },
      { verification: { google: '"><script>' } },
      { identity: { profiles: ['http://insecure.example'] } },
    ]) {
      expect(seoOptionsSchema.safeParse(bad).success).toBe(false)
    }
  })
})

const text = (value: string): AstNode => ({ type: 'text', text: value })
const paragraph = (...parts: AstNode[]): AstNode => ({ type: 'paragraph', content: parts })
const heading = (value: string): AstNode => ({
  type: 'heading',
  attrs: { level: 2 },
  content: [text(value)],
})
const filler = (count: number) =>
  Array.from({ length: count }, (_, index) => `word${index}`).join(' ')

describe('the SEO check', () => {
  test('a short post without a description or keyphrase gets clear things to do', () => {
    const result = analyse(
      {
        title: 'Tides',
        contentAst: { type: 'doc', content: [paragraph(text('Short.'))] },
        meta: {},
      },
      '',
    )
    const ids = Object.fromEntries(result.findings.map((finding) => [finding.id, finding.verdict]))
    expect(ids).toMatchObject({ title: 'fair', description: 'fair', length: 'poor', focus: 'fair' })
    expect(result.verdict).toBe('poor')
    expect(result.preview).toEqual({ title: 'Tides', description: 'Short.' })
  })

  test('a well made post with its keyphrase in the right places scores well', () => {
    const contentAst = {
      type: 'doc' as const,
      content: [
        paragraph(
          text('Reading tide tables is easier than it looks, once you know the columns. '),
          {
            type: 'text',
            text: 'Our guide',
            marks: [{ type: 'link', attrs: { href: '/guides/boats' } }],
          },
        ),
        heading('How tide tables work'),
        paragraph(text(filler(320))),
        { type: 'image', attrs: { src: '/media/chart.png', alt: 'A tide chart' } },
      ],
    }
    const result = analyse(
      {
        title: 'Reading tide tables: a guide for new sailors',
        contentAst,
        meta: {
          seo: {
            description:
              'How to read tide tables, column by column, so you know when the harbour is safe to leave and when to wait.',
          },
        },
      },
      'tide tables',
      'Harbour Notes',
    )
    expect(result.findings.filter((finding) => finding.verdict !== 'good')).toEqual([])
    expect(result.score).toBe(100)
    expect(result.verdict).toBe('good')
    expect(result.preview.title).toBe(
      'Reading tide tables: a guide for new sailors – Harbour Notes',
    )
  })

  test('a keyphrase that’s missing or overdone is pointed out, and images without words are counted', () => {
    const stuffed = Array.from({ length: 20 }, () => 'tide tables').join(' ')
    const result = analyse(
      {
        title: 'Boats',
        contentAst: {
          type: 'doc',
          content: [
            paragraph(text(stuffed)),
            { type: 'image', attrs: { src: '/a.png', alt: '' } },
            { type: 'image', attrs: { src: '/b.png' } },
          ],
        },
        meta: {},
      },
      'tide tables',
    )
    const by = Object.fromEntries(result.findings.map((finding) => [finding.id, finding]))
    expect(by['focus-title']?.verdict).toBe('poor')
    expect(by['focus-density']?.verdict).toBe('fair')
    expect(by['images']?.text).toContain('2 images have no alternative text')
  })
})
