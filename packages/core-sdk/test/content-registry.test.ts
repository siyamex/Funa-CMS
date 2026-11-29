import { describe, expect, test } from 'bun:test'
import { emptyAstDoc } from '@funa-cms/shared'
import { z } from 'zod'
import { createContentRegistry, RegistrationError } from '../src'

const eventType = {
  slug: 'event',
  labels: { singular: 'Event', plural: 'Events' },
  meta: { startsAt: z.iso.datetime(), capacity: z.number().int().positive().optional() },
}

const validPost = (type: string, meta?: unknown) => ({
  type,
  slug: 'x',
  title: 'X',
  contentAst: emptyAstDoc(),
  ...(meta === undefined ? {} : { meta }),
})

describe('post types', () => {
  test('post, page and the site parts are built in, and defaults are filled in', () => {
    const content = createContentRegistry()
    expect(content.listPostTypes().map((type) => type.slug)).toEqual([
      'post',
      'page',
      'part',
      'pattern',
    ])
    expect(content.getPostType('page')?.hierarchical).toBe(true)
    // Headers and footers never have an address of their own.
    expect(content.getPostType('part')).toMatchObject({ public: false, hasArchive: false })

    content.registerPostType(eventType)
    const event = content.getPostType('event')
    expect(event?.public).toBe(true)
    expect(event?.supports).toEqual(['title', 'revisions'])
  })

  test.each(['post', 'page'])('%s cannot be replaced', (slug) => {
    const content = createContentRegistry()
    const attempt = () =>
      content.registerPostType({ slug, labels: { singular: 'x', plural: 'xs' } })
    expect(attempt).toThrow(RegistrationError)
  })

  test('a slug can only be registered once, and the error names the holder', () => {
    const content = createContentRegistry()
    content.scoped('events').api.registerPostType(eventType)
    expect(() => content.scoped('rival').api.registerPostType(eventType)).toThrow('events')
  })

  test.each(['Event', 'has space', '', '../x'])('rejects the slug "%s"', (slug) => {
    const content = createContentRegistry()
    expect(() => content.registerPostType({ ...eventType, slug })).toThrow()
  })

  test('rejects a meta field that is not a Zod schema', () => {
    const content = createContentRegistry()
    expect(() =>
      content.registerPostType({ ...eventType, meta: { startsAt: 'string' as never } }),
    ).toThrow()
  })

  test.each(['seo', '__proto__', 'constructor', 'toString', 'has-dash', '1x'])(
    'rejects the meta field "%s"',
    (key) => {
      const content = createContentRegistry()
      const meta = Object.fromEntries([[key, z.string()]])
      expect(() => content.registerPostType({ ...eventType, meta })).toThrow(RegistrationError)
    },
  )
})

describe('meta validation', () => {
  test('a custom type enforces its own schema', () => {
    const content = createContentRegistry()
    content.registerPostType(eventType)
    const schema = content.metaSchemaFor('event')
    expect(schema.safeParse({ startsAt: '2026-01-01T00:00:00Z' }).success).toBe(true)
    expect(schema.safeParse({ startsAt: 'tomorrow' }).success).toBe(false)
    expect(schema.safeParse({}).success).toBe(false)
  })

  test('every type still validates the shared seo block', () => {
    const content = createContentRegistry()
    const schema = content.metaSchemaFor('post')
    expect(schema.safeParse({ seo: { noIndex: true } }).success).toBe(true)
    expect(schema.safeParse({ seo: { canonicalUrl: 'javascript:alert(1)' } }).success).toBe(false)
  })

  test('unknown keys survive, so a disabled plugin does not lose its data', () => {
    const content = createContentRegistry()
    const parsed = content.metaSchemaFor('post').parse({ fromDisabledPlugin: { a: 1 } })
    expect(parsed).toEqual({ fromDisabledPlugin: { a: 1 } })
  })

  test('a __proto__ key in stored JSON cannot pollute anything', () => {
    const content = createContentRegistry()
    const parsed = content
      .metaSchemaFor('post')
      .parse(JSON.parse('{"__proto__":{"polluted":true},"ok":1}')) as Record<string, unknown>
    expect(parsed['ok']).toBe(1)
    expect(parsed['polluted']).toBeUndefined()
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  test('posts of an uninstalled type stay editable under the base schema', () => {
    const content = createContentRegistry()
    expect(content.getPostType('ghost')).toBeUndefined()
    expect(content.metaSchemaFor('ghost').safeParse({ anything: 1 }).success).toBe(true)
  })

  test('postSchemasFor applies the meta rules to whole posts', () => {
    const content = createContentRegistry()
    content.registerPostType(eventType)
    const { create, update } = content.postSchemasFor('event')

    expect(create.safeParse(validPost('event', { startsAt: 'nope' })).success).toBe(false)
    expect(create.safeParse(validPost('event', { startsAt: '2026-01-01T00:00:00Z' })).success).toBe(
      true,
    )
    expect(update.safeParse({ version: 1, meta: { startsAt: 'nope' } }).success).toBe(false)
    expect(update.safeParse({ version: 1, title: 'no meta in this patch' }).success).toBe(true)
  })

  test('leaving meta out still runs it through validation', () => {
    const content = createContentRegistry()
    content.registerPostType(eventType)
    expect(content.postSchemasFor('event').create.safeParse(validPost('event')).success).toBe(false)
    expect(content.postSchemasFor('post').create.parse(validPost('post')).meta).toEqual({})
  })
})

describe('extendPostMeta', () => {
  test('two plugins can both add fields to the same type', () => {
    const content = createContentRegistry()
    content.scoped('a').api.extendPostMeta('post', { aField: z.string().optional() })
    content.scoped('b').api.extendPostMeta('post', { bField: z.number().optional() })
    const schema = content.metaSchemaFor('post')
    expect(schema.safeParse({ aField: 'x', bField: 1 }).success).toBe(true)
    expect(schema.safeParse({ aField: 1 }).success).toBe(false)
    expect(schema.safeParse({ bField: 'x' }).success).toBe(false)
  })

  test('a required field is refused, because existing posts would become invalid', () => {
    const content = createContentRegistry()
    expect(() => content.extendPostMeta('post', { sku: z.string() })).toThrow('must be optional')
    expect(content.metaSchemaFor('post').safeParse({}).success).toBe(true)
  })

  test('a field with a default is accepted', () => {
    const content = createContentRegistry()
    content.extendPostMeta('post', { views: z.number().default(0) })
    expect(content.metaSchemaFor('post').parse({})).toEqual({ views: 0 })
  })

  test('field name collisions are refused in either registration order', () => {
    const content = createContentRegistry()
    content.extendPostMeta('post', { shared: z.string().optional() })
    expect(() => content.extendPostMeta('post', { shared: z.string().optional() })).toThrow(
      'already taken',
    )

    content.registerPostType(eventType)
    expect(() => content.extendPostMeta('event', { startsAt: z.string().optional() })).toThrow(
      'already taken',
    )

    content.extendPostMeta('course', { room: z.string().optional() })
    expect(() =>
      content.registerPostType({
        slug: 'course',
        labels: { singular: 'c', plural: 'cs' },
        meta: { room: z.string() },
      }),
    ).toThrow('already taken')
  })

  test('a rejected call registers none of its fields', () => {
    const content = createContentRegistry()
    expect(() =>
      content.extendPostMeta('post', { good: z.number().optional(), bad: z.string() }),
    ).toThrow()
    expect(content.metaSchemaFor('post').safeParse({ good: 'not a number' }).success).toBe(true)
  })

  test('a type registered after the extension still picks it up', () => {
    const content = createContentRegistry()
    content.extendPostMeta('course', { room: z.string().optional() })
    expect(content.orphanedExtensions()).toEqual(['course'])

    content.registerPostType({ slug: 'course', labels: { singular: 'c', plural: 'cs' } })

    expect(content.orphanedExtensions()).toEqual([])
    expect(content.metaSchemaFor('course').safeParse({ room: 1 }).success).toBe(false)
  })

  test('new registrations are seen by schemas fetched afterwards', () => {
    const content = createContentRegistry()
    expect(content.metaSchemaFor('post').safeParse({ late: 1 }).success).toBe(true)
    content.extendPostMeta('post', { late: z.string().optional() })
    expect(content.metaSchemaFor('post').safeParse({ late: 1 }).success).toBe(false)
    expect(
      content.postSchemasFor('post').create.safeParse(validPost('post', { late: 1 })).success,
    ).toBe(false)
  })
})

describe('taxonomies', () => {
  test('custom taxonomies are listed, and duplicates and built-ins are refused', () => {
    const content = createContentRegistry()
    const genre = { slug: 'genre', name: 'Genres', postTypes: ['book'] }
    content.registerTaxonomy(genre)
    expect(content.listTaxonomies().map((taxonomy) => taxonomy.slug)).toEqual(['genre'])
    expect(() => content.registerTaxonomy(genre)).toThrow(RegistrationError)
    expect(() => content.registerTaxonomy({ ...genre, slug: 'category' })).toThrow('built in')
  })
})

describe('scoped close', () => {
  test('removes only that plugin registrations, and refuses later ones', () => {
    const content = createContentRegistry()
    const events = content.scoped('events')
    events.api.registerPostType(eventType)
    events.api.extendPostMeta('post', { ticket: z.string().optional() })
    events.api.registerTaxonomy({ slug: 'venue', name: 'Venues', postTypes: ['event'] })
    content.scoped('other').api.extendPostMeta('post', { other: z.string().optional() })

    events.close()

    expect(content.getPostType('event')).toBeUndefined()
    expect(content.listTaxonomies()).toEqual([])
    const schema = content.metaSchemaFor('post')
    expect(schema.safeParse({ ticket: 1 }).success).toBe(true)
    expect(schema.safeParse({ other: 1 }).success).toBe(false)
    expect(() => events.api.registerPostType(eventType)).toThrow('no longer active')
  })
})
