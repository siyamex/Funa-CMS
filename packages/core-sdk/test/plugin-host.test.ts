import { describe, expect, test } from 'bun:test'
import type { Post } from '@funa-cms/db/schema'
import { emptyAstDoc } from '@funa-cms/shared'
import { z } from 'zod'
import {
  createContentRegistry,
  createCoreValidators,
  createHookEngine,
  createPluginHost,
  definePlugin,
  HookAbortError,
  type PluginDefinition,
  type PluginLogger,
  type PostContentDraft,
  SDK_API_VERSION,
} from '../src'
import { eventsPlugin } from './fixtures/events-plugin'

const silent: PluginLogger = { info() {}, warn() {}, error() {} }

const setup = (setupTimeoutMs?: number) => {
  const content = createContentRegistry()
  const failures: unknown[] = []
  const hooks = createHookEngine({
    validators: createCoreValidators(content),
    onError: (failure) => failures.push(failure),
  })
  const host = createPluginHost({
    hooks,
    content,
    createLogger: () => silent,
    ...(setupTimeoutMs ? { setupTimeoutMs } : {}),
  })
  return { hooks, content, host, failures }
}

const plugin = (slug: string, overrides: Partial<PluginDefinition> = {}): PluginDefinition => ({
  slug,
  name: slug,
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup() {},
  ...overrides,
})

const refs = (...slugs: string[]) => slugs.map((slug) => ({ slug, options: {} }))

const stateOf = (statuses: { slug: string; state: string }[]) =>
  Object.fromEntries(statuses.map((status) => [status.slug, status.state]))

const context = { post: { id: '1' } as Post }

describe('activation', () => {
  test('only plugins listed as active are set up', async () => {
    const { host } = setup()
    const ran: string[] = []
    const statuses = await host.load({
      installed: [
        plugin('on', { setup: () => void ran.push('on') }),
        plugin('off', { setup: () => void ran.push('off') }),
      ],
      active: refs('on'),
    })
    expect(ran).toEqual(['on'])
    expect(stateOf(statuses)).toEqual({ on: 'active' })
  })

  test('a plugin removed from disk but still in settings does not stop the boot', async () => {
    const { host } = setup()
    const statuses = await host.load({ installed: [plugin('here')], active: refs('gone', 'here') })
    expect(stateOf(statuses)).toEqual({ gone: 'missing', here: 'active' })
    expect(statuses[0]?.message).toBe('Not installed')
    expect(statuses[0]?.version).toBeNull()
  })

  test('listing a plugin twice sets it up once, with the first options', async () => {
    const { host } = setup()
    const seen: unknown[] = []
    const twice = plugin('twice', {
      options: z.object({ n: z.number() }),
      setup: ({ options }) => void seen.push(options),
    })
    await host.load({
      installed: [twice],
      active: [
        { slug: 'twice', options: { n: 1 } },
        { slug: 'twice', options: { n: 2 } },
      ],
    })
    expect(seen).toEqual([{ n: 1 }])
  })

  test('a host can only load once', async () => {
    const { host } = setup()
    await host.load({ installed: [], active: [] })
    await expect(host.load({ installed: [], active: [] })).rejects.toThrow('already loaded')
  })
})

describe('options', () => {
  test('are validated, with defaults applied', async () => {
    const { host } = setup()
    let seen: unknown
    const withOptions = definePlugin({
      slug: 'opts',
      name: 'o',
      version: '1',
      apiVersion: SDK_API_VERSION,
      options: z.object({ size: z.number().default(5) }),
      setup: ({ options }) => {
        seen = options
      },
    })
    await host.load({ installed: [withOptions], active: refs('opts') })
    expect(seen).toEqual({ size: 5 })
  })

  test('invalid options fail that plugin alone, naming the field', async () => {
    const { host } = setup()
    const strict = plugin('strict', { options: z.object({ size: z.number() }) })
    const statuses = await host.load({
      installed: [strict, plugin('fine')],
      active: [
        { slug: 'strict', options: { size: 'big' } },
        { slug: 'fine', options: {} },
      ],
    })
    expect(stateOf(statuses)).toEqual({ strict: 'failed', fine: 'active' })
    expect(statuses.find((s) => s.slug === 'strict')?.message).toContain('size')
  })
})

describe('failure isolation', () => {
  test('a throwing setup is rolled back completely, and others still load', async () => {
    const { host, hooks, content } = setup()
    const broken = plugin('broken', {
      setup({ hooks: h, content: c }) {
        h.addFilter('post:afterRender', () => 'hijacked')
        h.addAction('post:onPublish', () => {})
        c.registerPostType({ slug: 'partial', labels: { singular: 'p', plural: 'ps' } })
        c.extendPostMeta('post', { partial: z.string().optional() })
        throw new Error('setup exploded')
      },
    })

    const statuses = await host.load({
      installed: [broken, plugin('fine')],
      active: refs('broken', 'fine'),
    })

    expect(stateOf(statuses)).toEqual({ broken: 'failed', fine: 'active' })
    expect(statuses[0]?.message).toBe('setup exploded')
    expect(await hooks.applyFilters('post:afterRender', 'clean', context)).toBe('clean')
    expect(hooks.hasAction('post:onPublish')).toBe(false)
    expect(content.getPostType('partial')).toBeUndefined()
    expect(content.metaSchemaFor('post').safeParse({ partial: 1 }).success).toBe(true)
  })

  test('a post type clash fails the second plugin only', async () => {
    const { host, content } = setup()
    const type = { slug: 'event', labels: { singular: 'e', plural: 'es' } }
    const statuses = await host.load({
      installed: [
        plugin('first', { setup: ({ content: c }) => c.registerPostType(type) }),
        plugin('second', { setup: ({ content: c }) => c.registerPostType(type) }),
      ],
      active: refs('first', 'second'),
    })
    expect(stateOf(statuses)).toEqual({ first: 'active', second: 'failed' })
    expect(statuses[1]?.message).toContain('first')
    expect(content.getPostType('event')).toBeDefined()
  })

  test('a hanging setup times out, and cannot register anything later', async () => {
    const { host, hooks } = setup(10)
    let lateError: unknown
    const slow = plugin('slow', {
      async setup({ hooks: h }) {
        await Bun.sleep(40)
        try {
          h.addFilter('post:afterRender', () => 'late')
        } catch (error) {
          lateError = error
        }
      },
    })
    const statuses = await host.load({ installed: [slow], active: refs('slow') })
    expect(statuses[0]?.state).toBe('failed')
    expect(statuses[0]?.message).toContain('timed out')

    await Bun.sleep(60)
    expect((lateError as Error).message).toContain('no longer active')
    expect(hooks.hasFilter('post:afterRender')).toBe(false)
  })

  test('an API version mismatch is reported rather than risking a crash', async () => {
    const { host } = setup()
    let ran = false
    const old = plugin('old', {
      apiVersion: SDK_API_VERSION + 1,
      setup: () => {
        ran = true
      },
    })
    const statuses = await host.load({ installed: [old], active: refs('old') })
    expect(statuses[0]?.state).toBe('failed')
    expect(statuses[0]?.message).toContain('SDK API')
    expect(ran).toBe(false)
  })

  test('a malformed definition is reported', async () => {
    const { host } = setup()
    const statuses = await host.load({
      installed: [plugin('Bad Slug'), { slug: 'noversion' } as PluginDefinition],
      active: refs('Bad Slug', 'noversion'),
    })
    expect(stateOf(statuses)).toEqual({ 'Bad Slug': 'failed', noversion: 'failed' })
  })

  test('two installed plugins claiming one slug are both refused', async () => {
    const { host } = setup()
    let ran = false
    const statuses = await host.load({
      installed: [
        plugin('same', {
          setup: () => {
            ran = true
          },
        }),
        plugin('same', {
          setup: () => {
            ran = true
          },
        }),
      ],
      active: refs('same'),
    })
    expect(statuses.map((s) => s.state)).toEqual(['failed'])
    expect(ran).toBe(false)
  })
})

describe('dependencies', () => {
  test('are set up first, regardless of settings order', async () => {
    const { host } = setup()
    const order: string[] = []
    const track = (slug: string, dependencies: string[] = []) =>
      plugin(slug, { dependencies, setup: () => void order.push(slug) })
    await host.load({
      installed: [track('c', ['b']), track('a'), track('b', ['a'])],
      active: refs('c', 'b', 'a'),
    })
    expect(order).toEqual(['a', 'b', 'c'])
  })

  test('a dependency that is not active blocks the plugin, and says which', async () => {
    const { host } = setup()
    const statuses = await host.load({
      installed: [plugin('needs', { dependencies: ['absent'] }), plugin('absent')],
      active: refs('needs'),
    })
    expect(statuses[0]?.state).toBe('blocked')
    expect(statuses[0]?.message).toContain('absent')
  })

  test('a failed dependency blocks everything that relies on it, transitively', async () => {
    const { host } = setup()
    const statuses = await host.load({
      installed: [
        plugin('base', {
          setup: () => {
            throw new Error('nope')
          },
        }),
        plugin('middle', { dependencies: ['base'] }),
        plugin('top', { dependencies: ['middle'] }),
        plugin('unrelated'),
      ],
      active: refs('top', 'middle', 'base', 'unrelated'),
    })
    expect(stateOf(statuses)).toEqual({
      base: 'failed',
      middle: 'blocked',
      top: 'blocked',
      unrelated: 'active',
    })
  })

  test('a dependency cycle blocks its members, and nothing hangs', async () => {
    const { host } = setup()
    const ran: string[] = []
    const member = (slug: string, dependencies: string[]) =>
      plugin(slug, { dependencies, setup: () => void ran.push(slug) })
    const statuses = await host.load({
      installed: [
        member('a', ['b']),
        member('b', ['c']),
        member('c', ['a']),
        member('after', ['a']),
        member('free', []),
      ],
      active: refs('a', 'b', 'c', 'after', 'free'),
    })
    expect(stateOf(statuses)).toEqual({
      a: 'blocked',
      b: 'blocked',
      c: 'blocked',
      after: 'blocked',
      free: 'active',
    })
    expect(ran).toEqual(['free'])
    expect(statuses[0]?.message).toContain('circular')
  })
})

describe('dispose', () => {
  test('tears down in reverse order and removes registrations', async () => {
    const { host, hooks, content } = setup()
    const order: string[] = []
    const make = (slug: string, dependencies: string[] = []) =>
      plugin(slug, {
        dependencies,
        setup({ hooks: h, content: c }) {
          h.addAction('post:onPublish', () => {})
          c.registerPostType({ slug: `${slug}-type`, labels: { singular: 's', plural: 'p' } })
        },
        teardown: () => void order.push(slug),
      })
    await host.load({ installed: [make('a'), make('b', ['a'])], active: refs('a', 'b') })

    await host.dispose()

    expect(order).toEqual(['b', 'a'])
    expect(hooks.hasAction('post:onPublish')).toBe(false)
    expect(content.getPostType('a-type')).toBeUndefined()
    expect(host.statuses()).toEqual([])
  })

  test('a failing or hanging teardown does not stop the others', async () => {
    const { host, hooks } = setup(10)
    const order: string[] = []
    await host.load({
      installed: [
        plugin('a', { teardown: () => void order.push('a') }),
        plugin('b', {
          setup: ({ hooks: h }) => void h.addAction('post:onPublish', () => {}),
          teardown: () => new Promise(() => {}),
        }),
        plugin('c', {
          teardown: () => {
            throw new Error('nope')
          },
        }),
      ],
      active: refs('a', 'b', 'c'),
    })
    await host.dispose()
    expect(order).toEqual(['a'])
    expect(hooks.hasAction('post:onPublish')).toBe(false)
  })

  test('teardown keeps its `this`', async () => {
    const { host } = setup()
    let seen = ''
    const withThis = {
      ...plugin('self'),
      teardown(this: PluginDefinition) {
        seen = this.slug
      },
    }
    await host.load({ installed: [withThis], active: refs('self') })
    await host.dispose()
    expect(seen).toBe('self')
  })
})

describe('a real plugin, end to end', () => {
  const draft = (overrides: Partial<PostContentDraft> = {}): PostContentDraft => ({
    slug: 'launch',
    title: 'Launch',
    excerpt: null,
    contentAst: emptyAstDoc(),
    featuredImageId: null,
    locale: null,
    direction: null,
    meta: { startsAt: '2026-01-01T00:00:00Z' },
    ...overrides,
  })
  const saving = (postType: string) => ({
    postType,
    postId: null,
    status: 'draft' as const,
    actor: null,
    previous: null,
  })

  test('its post type, meta rules, filters and custom hooks all work', async () => {
    const { host, hooks, content } = setup()
    const statuses = await host.load({
      installed: [eventsPlugin],
      active: [{ slug: 'events', options: { currency: 'BDT' } }],
    })
    expect(stateOf(statuses)).toEqual({ events: 'active' })

    expect(content.getPostType('event')?.labels.plural).toBe('Events')
    const { create } = content.postSchemasFor('event')
    expect(
      create.safeParse({
        type: 'event',
        slug: 'x',
        title: 'X',
        contentAst: emptyAstDoc(),
        meta: { startsAt: 'whenever' },
      }).success,
    ).toBe(false)

    const saved = await hooks.applyFilters('post:beforeSave', draft(), saving('event'))
    expect(saved.slug).toBe('launch')

    await expect(
      hooks.applyFilters('post:beforeSave', draft({ slug: 'admin' }), saving('event')),
    ).rejects.toBeInstanceOf(HookAbortError)

    const tags = await hooks.applyFilters('seo:metaTags', [], {
      post: null,
      url: '/',
      locale: 'en',
      route: 'home',
    })
    expect(tags).toEqual([{ kind: 'meta', attribute: 'name', key: 'currency', content: 'BDT' }])

    expect(await hooks.applyFilters('events:ticketPrice', 25, { eventId: 'free' })).toBe(0)
  })

  test('its options are validated', async () => {
    const { host } = setup()
    const statuses = await host.load({
      installed: [eventsPlugin],
      active: [{ slug: 'events', options: { currency: 'TOO-LONG' } }],
    })
    expect(statuses[0]?.state).toBe('failed')
    expect(statuses[0]?.message).toContain('currency')
  })
})

describe('core validators', () => {
  const draft: PostContentDraft = {
    slug: 'ok',
    title: 'OK',
    excerpt: null,
    contentAst: emptyAstDoc(),
    featuredImageId: null,
    locale: null,
    direction: null,
    meta: {},
  }
  const saving = {
    postType: 'post',
    postId: null,
    status: 'draft' as const,
    actor: null,
    previous: null,
  }

  test('a filter that corrupts the AST is rejected, and the good value carries on', async () => {
    const { hooks, failures } = setup()
    hooks.addFilter(
      'post:beforeSave',
      (value) => ({ ...value, contentAst: '<p>raw html</p>' }) as never,
    )
    const result = await hooks.applyFilters('post:beforeSave', draft, saving)
    expect(result.contentAst).toEqual(emptyAstDoc())
    expect(failures.length).toBe(1)
  })

  test('a filter cannot smuggle status into a save, even by casting', async () => {
    const { hooks, failures } = setup()
    hooks.addFilter('post:beforeSave', (value) => ({ ...value, status: 'published' }) as never)
    const result = await hooks.applyFilters('post:beforeSave', draft, saving)
    expect(result).not.toHaveProperty('status')
    expect(failures.length).toBe(1)
  })

  test('meta returned by a filter is checked against the post type rules', async () => {
    const { hooks, content, failures } = setup()
    content.extendPostMeta('post', { rating: z.number().optional() })
    hooks.addFilter('post:beforeSave', (value) => ({ ...value, meta: { rating: 'five' } }))
    const result = await hooks.applyFilters('post:beforeSave', draft, saving)
    expect(result.meta).toEqual({})
    expect(failures.length).toBe(1)
  })

  test('meta tags with an unsafe link are refused', async () => {
    const { hooks, failures } = setup()
    hooks.addFilter('seo:metaTags', () => [
      { kind: 'link', rel: 'canonical', href: 'javascript:alert(1)' },
    ])
    const result = await hooks.applyFilters('seo:metaTags', [], {
      post: null,
      url: '/',
      locale: 'en',
      route: 'home',
    })
    expect(result).toEqual([])
    expect(failures.length).toBe(1)
  })
})

describe('sign-in services', () => {
  test('each service plugins ask for is offered once, in the usual order', async () => {
    const { host } = setup()
    await host.load({
      installed: [
        plugin('a', { setup: ({ auth }) => auth.enableSocialSignIn('github') }),
        plugin('b', {
          setup: ({ auth }) => {
            auth.enableSocialSignIn('google')
            auth.enableSocialSignIn('github')
          },
        }),
      ],
      active: refs('a', 'b'),
    })
    expect(host.socialSignIn()).toEqual(['google', 'github'])
  })

  test('a service the site doesn’t know fails the plugin, and what a failed plugin asked for is dropped', async () => {
    const { host } = setup()
    const statuses = await host.load({
      installed: [
        plugin('typo', {
          setup: ({ auth }) => auth.enableSocialSignIn('myspace' as never),
        }),
        plugin('half', {
          setup: ({ auth }) => {
            auth.enableSocialSignIn('discord')
            throw new Error('Broke after asking')
          },
        }),
      ],
      active: refs('typo', 'half'),
    })
    expect(stateOf(statuses)).toEqual({ typo: 'failed', half: 'failed' })
    expect(statuses.find((status) => status.slug === 'typo')?.message).toContain('myspace')
    expect(host.socialSignIn()).toEqual([])
  })

  test('nothing is offered once the plugins are shut down', async () => {
    const { host } = setup()
    let later: ((provider: 'google') => void) | null = null
    await host.load({
      installed: [
        plugin('a', {
          setup: ({ auth }) => {
            auth.enableSocialSignIn('microsoft')
            later = (provider) => auth.enableSocialSignIn(provider)
          },
        }),
      ],
      active: refs('a'),
    })
    expect(host.socialSignIn()).toEqual(['microsoft'])
    await host.dispose()
    expect(host.socialSignIn()).toEqual([])
    expect(() => later?.('google')).toThrow('no longer active')
  })
})
