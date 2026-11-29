import { describe, expect, test } from 'bun:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Post } from '@funa-cms/db/schema'
import {
  createHookEngine,
  HookAbortError,
  HookContractError,
  type HookEngineOptions,
  HookFailedError,
  type HookFailure,
  HookRecursionError,
  HookTimeoutError,
} from '../src'

const post = {
  id: 'p1',
  title: 'Title',
  slug: 'title',
  meta: { nested: { count: 1 } },
  publishedAt: new Date('2026-01-01T00:00:00Z'),
} as unknown as Post
const context = { post }

const engineWithFailures = (options: HookEngineOptions = {}) => {
  const failures: HookFailure[] = []
  const hooks = createHookEngine({ onError: (failure) => failures.push(failure), ...options })
  return { hooks, failures }
}

const event = { post, previous: null, actor: null }

describe('filters', () => {
  test('return the input untouched when nothing is registered', async () => {
    const { hooks } = engineWithFailures()
    expect(await hooks.applyFilters('post:afterRender', '<p>x</p>', context)).toBe('<p>x</p>')
    expect(hooks.hasFilter('post:afterRender')).toBe(false)
  })

  test('pipe the value through callbacks, sync or async', async () => {
    const { hooks } = engineWithFailures()
    hooks.addFilter('post:afterRender', (html) => `${html}a`)
    hooks.addFilter('post:afterRender', async (html) => `${html}b`)
    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('ab')
  })

  test('run by priority, lowest first, keeping registration order on ties', async () => {
    const { hooks } = engineWithFailures()
    hooks.addFilter('post:afterRender', (html) => `${html}late`, 20)
    hooks.addFilter('post:afterRender', (html) => `${html}1`)
    hooks.addFilter('post:afterRender', (html) => `${html}2`, 10)
    hooks.addFilter('post:afterRender', (html) => `${html}early`, { priority: -5 })
    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('early12late')
  })

  test.each([NaN, Infinity])('reject a priority of %d', (priority) => {
    const { hooks } = engineWithFailures()
    expect(() => hooks.addFilter('post:afterRender', (html) => html, priority)).toThrow(TypeError)
  })

  test('skip a throwing callback, report it, and continue', async () => {
    const { hooks, failures } = engineWithFailures()
    hooks.addFilter('post:afterRender', (html) => `${html}a`)
    hooks.addFilter('post:afterRender', () => {
      throw new Error('plugin bug')
    })
    hooks.addFilter('post:afterRender', (html) => `${html}c`)

    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('ac')
    expect(failures.length).toBe(1)
    expect(failures[0]?.hook).toBe('post:afterRender')
    expect((failures[0]?.error as Error | undefined)?.message).toBe('plugin bug')
  })

  test('discard changes a filter made before it failed, and never touch the caller value', async () => {
    const { hooks } = engineWithFailures()
    const original = [{ kind: 'title' as const, text: 'original' }]
    hooks.addFilter('seo:metaTags', (tags) => {
      tags[0] = { kind: 'title', text: 'corrupted' }
      tags.pop()
      throw new Error('half-way through')
    })
    hooks.addFilter('seo:metaTags', (tags) => {
      expect(tags).toEqual([{ kind: 'title', text: 'original' }])
      return [...tags, { kind: 'title', text: 'added' }]
    })

    const result = await hooks.applyFilters('seo:metaTags', original, {
      post: null,
      url: '/',
      locale: 'en',
      route: 'home',
    })

    expect(result.length).toBe(2)
    expect(original).toEqual([{ kind: 'title', text: 'original' }])
  })

  test('a filter that forgets to return keeps the previous value, rather than wiping it', async () => {
    const { hooks, failures } = engineWithFailures()
    hooks.addFilter('post:afterRender', (() => {}) as never)
    expect(await hooks.applyFilters('post:afterRender', '<p>safe</p>', context)).toBe('<p>safe</p>')
    expect(failures[0]?.error).toBeInstanceOf(HookContractError)
  })

  test('context is frozen deeply and shared without exposing the caller object', async () => {
    const { hooks } = engineWithFailures()
    let error: unknown
    hooks.addFilter('post:afterRender', (html, ctx) => {
      try {
        ;(ctx.post.meta as { nested: { count: number } }).nested.count = 99
      } catch (caught) {
        error = caught
      }
      expect(ctx.post.publishedAt).toBeInstanceOf(Date)
      return html
    })
    await hooks.applyFilters('post:afterRender', '', context)

    expect(error).toBeInstanceOf(TypeError)
    expect((post.meta as { nested: { count: number } }).nested.count).toBe(1)
    expect(Object.isFrozen(post)).toBe(false)
  })

  test('HookAbortError reaches the caller and stops later callbacks', async () => {
    const { hooks, failures } = engineWithFailures()
    let ran = false
    hooks.addFilter('post:afterRender', () => {
      throw new HookAbortError('Slug is reserved')
    })
    hooks.addFilter('post:afterRender', (html) => {
      ran = true
      return html
    })

    await expect(hooks.applyFilters('post:afterRender', '', context)).rejects.toThrow(
      'Slug is reserved',
    )
    expect(ran).toBe(false)
    expect(failures).toEqual([])
  })

  test('a critical failure aborts rather than continuing unprotected', async () => {
    const { hooks } = engineWithFailures()
    const scoped = hooks.scoped('sanitizer')
    scoped.api.addFilter(
      'post:afterRender',
      () => {
        throw new Error('sanitizer broke')
      },
      { critical: true },
    )

    const failure = await hooks.applyFilters('post:afterRender', '', context).catch((e) => e)
    expect(failure).toBeInstanceOf(HookFailedError)
    expect(failure.plugin).toBe('sanitizer')
    expect(failure.cause.message).toBe('sanitizer broke')
  })

  test('a callback may be removed, or the list changed, while a dispatch is running', async () => {
    const { hooks } = engineWithFailures()
    const second = (html: string) => `${html}2`
    hooks.addFilter('post:afterRender', (html) => {
      hooks.removeFilter('post:afterRender', second)
      hooks.addFilter('post:afterRender', (next) => `${next}3`)
      return `${html}1`
    })
    hooks.addFilter('post:afterRender', second)

    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('12')
  })

  test('addFilter returns a function that removes only that registration', async () => {
    const { hooks } = engineWithFailures()
    const shared = (html: string) => `${html}x`
    const removeFirst = hooks.addFilter('post:afterRender', shared)
    hooks.addFilter('post:afterRender', shared)
    removeFirst()
    removeFirst()
    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('x')
  })
})

describe('timeouts', () => {
  test('a hanging filter is skipped, its signal aborts, and the request continues', async () => {
    const { hooks, failures } = engineWithFailures()
    let signal: AbortSignal | undefined
    hooks.addFilter(
      'post:afterRender',
      (_html, _ctx, call) => {
        signal = call.signal
        return new Promise<string>(() => {})
      },
      { timeoutMs: 10 },
    )

    expect(await hooks.applyFilters('post:afterRender', 'kept', context)).toBe('kept')
    expect(failures[0]?.error).toBeInstanceOf(HookTimeoutError)
    expect(signal?.aborted).toBe(true)
  })

  test('a result arriving after the timeout is ignored and causes no unhandled rejection', async () => {
    const { hooks } = engineWithFailures()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)

    hooks.addFilter(
      'post:afterRender',
      async () => {
        await Bun.sleep(30)
        throw new Error('late failure')
      },
      { timeoutMs: 5 },
    )
    expect(await hooks.applyFilters('post:afterRender', 'kept', context)).toBe('kept')
    await Bun.sleep(50)

    process.off('unhandledRejection', onUnhandled)
    expect(unhandled).toEqual([])
  })

  test('engine defaults apply, and a registration can override them', async () => {
    const { hooks, failures } = engineWithFailures({ filterTimeoutMs: 5 })
    hooks.addFilter('post:afterRender', async (html) => {
      await Bun.sleep(30)
      return `${html}slow-default`
    })
    hooks.addFilter(
      'post:afterRender',
      async (html) => {
        await Bun.sleep(30)
        return `${html}slow-allowed`
      },
      { timeoutMs: 1000 },
    )
    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('slow-allowed')
    expect(failures.length).toBe(1)
  })
})

describe('validators', () => {
  const stringOnly = {
    'post:afterRender': () =>
      ({
        safeParseAsync: async (value: unknown) =>
          typeof value === 'string'
            ? { success: true, data: value.trim() }
            : {
                success: false,
                error: { issues: [{ path: [], message: 'Expected a string' }] },
              },
      }) as never,
  }

  test('a wrong result is rejected at the plugin that produced it', async () => {
    const { hooks, failures } = engineWithFailures({ validators: stringOnly })
    hooks.scoped('bad').api.addFilter('post:afterRender', (() => 42) as never)
    hooks.addFilter('post:afterRender', (html) => `${html}!`)

    expect(await hooks.applyFilters('post:afterRender', 'ok', context)).toBe('ok!')
    expect(failures[0]?.plugin).toBe('bad')
    expect((failures[0]?.error as Error | undefined)?.message).toContain('Expected a string')
  })

  test('the parsed output is what moves on', async () => {
    const { hooks } = engineWithFailures({ validators: stringOnly })
    hooks.addFilter('post:afterRender', (html) => `  ${html}  `)
    expect(await hooks.applyFilters('post:afterRender', 'x', context)).toBe('x')
  })
})

describe('actions', () => {
  test('run in priority order, and resolve with no failures', async () => {
    const { hooks } = engineWithFailures()
    const order: string[] = []
    hooks.addAction('post:onPublish', () => void order.push('second'), 20)
    hooks.addAction('post:onPublish', async () => void order.push('first'), 1)
    expect(await hooks.doAction('post:onPublish', event)).toEqual({ failures: [] })
    expect(order).toEqual(['first', 'second'])
  })

  test('every callback runs even when an earlier one fails', async () => {
    const { hooks, failures } = engineWithFailures()
    let purged = false
    hooks.scoped('webhooks').api.addAction('post:onPublish', () => {
      throw new Error('endpoint down')
    })
    hooks.addAction('post:onPublish', () => {
      purged = true
    })

    const result = await hooks.doAction('post:onPublish', event)

    expect(purged).toBe(true)
    expect(result.failures.length).toBe(1)
    expect(result.failures[0]?.plugin).toBe('webhooks')
    expect(failures.length).toBe(1)
  })

  test('HookAbortError cannot veto an event that already happened', async () => {
    const { hooks } = engineWithFailures()
    hooks.addAction('post:onPublish', () => {
      throw new HookAbortError('too late')
    })
    const result = await hooks.doAction('post:onPublish', event)
    expect(result.failures.length).toBe(1)
  })

  test('a critical failure is thrown, but only after every callback ran', async () => {
    const { hooks } = engineWithFailures()
    let later = false
    hooks.addAction(
      'post:onPublish',
      () => {
        throw new Error('audit log failed')
      },
      { critical: true },
    )
    hooks.addAction('post:onPublish', () => {
      later = true
    })
    await expect(hooks.doAction('post:onPublish', event)).rejects.toBeInstanceOf(HookFailedError)
    expect(later).toBe(true)
  })

  test('payloads cannot be altered by one callback for the next', async () => {
    const { hooks } = engineWithFailures()
    let seen = ''
    hooks.addAction('post:onPublish', ({ post: p }) => {
      expect(() => {
        ;(p as { title: string }).title = 'changed'
      }).toThrow(TypeError)
    })
    hooks.addAction('post:onPublish', ({ post: p }) => {
      seen = p.title
    })
    await hooks.doAction('post:onPublish', event)
    expect(seen).toBe('Title')
  })
})

describe('deferAction', () => {
  test('returns at once and hands the work to waitUntil', async () => {
    const { hooks } = engineWithFailures()
    let done = false
    hooks.addAction('post:onPublish', async () => {
      await Bun.sleep(10)
      done = true
    })
    const pending: Promise<unknown>[] = []

    hooks.deferAction('post:onPublish', event, { waitUntil: (work) => pending.push(work) })

    expect(done).toBe(false)
    await Promise.all(pending)
    expect(done).toBe(true)
  })

  test('uses a snapshot of the payload, so the caller can keep changing its object', async () => {
    const { hooks } = engineWithFailures()
    let seen = ''
    hooks.addAction('post:onPublish', async ({ post: p }) => {
      await Bun.sleep(5)
      seen = p.title
    })
    const mine = { ...event, post: { ...post, title: 'at publish' } }
    const pending: Promise<unknown>[] = []

    hooks.deferAction('post:onPublish', mine, { waitUntil: (work) => pending.push(work) })
    mine.post.title = 'changed afterwards'
    await Promise.all(pending)

    expect(seen).toBe('at publish')
  })

  test('a critical failure in deferred work is reported once, not left unhandled', async () => {
    const { hooks, failures } = engineWithFailures()
    hooks.addAction(
      'post:onPublish',
      () => {
        throw new Error('boom')
      },
      { critical: true },
    )
    const pending: Promise<unknown>[] = []
    hooks.deferAction('post:onPublish', event, { waitUntil: (work) => pending.push(work) })
    await Promise.all(pending)
    expect(failures.length).toBe(1)
    expect((failures[0]?.error as Error | undefined)?.message).toBe('boom')
  })

  test('a recursion error in deferred work is reported too', async () => {
    const { hooks, failures } = engineWithFailures({
      asyncContext: new AsyncLocalStorage<number>(),
      maxDepth: 2,
    })
    hooks.addAction('post:onPublish', async (payload) => {
      await hooks.doAction('post:onPublish', payload as never)
    })
    const pending: Promise<unknown>[] = []
    hooks.deferAction('post:onPublish', event, { waitUntil: (work) => pending.push(work) })
    await Promise.all(pending)
    expect(failures.some((failure) => failure.error instanceof HookRecursionError)).toBe(true)
  })
})

describe('recursion guard', () => {
  const guarded = (maxDepth = 4) =>
    engineWithFailures({ asyncContext: new AsyncLocalStorage<number>(), maxDepth })

  test('an action that re-fires itself stops with a clear error, across awaits', async () => {
    const { hooks } = guarded()
    let calls = 0
    hooks.addAction('post:onPublish', async (payload) => {
      calls += 1
      await Bun.sleep(1)
      await hooks.doAction('post:onPublish', payload as never)
    })

    await expect(hooks.doAction('post:onPublish', event)).rejects.toBeInstanceOf(HookRecursionError)
    expect(calls).toBe(4)
  })

  test('the error passes through filters instead of being isolated as a plugin bug', async () => {
    const { hooks, failures } = guarded(2)
    hooks.addFilter('post:afterRender', (html, ctx) =>
      hooks.applyFilters('post:afterRender', html, ctx as never),
    )
    await expect(hooks.applyFilters('post:afterRender', '', context)).rejects.toBeInstanceOf(
      HookRecursionError,
    )
    expect(failures).toEqual([])
  })

  test('concurrent requests do not count as nesting', async () => {
    const { hooks } = guarded(2)
    hooks.addAction('post:onPublish', () => Bun.sleep(5))
    const results = await Promise.all(
      Array.from({ length: 50 }, () => hooks.doAction('post:onPublish', event)),
    )
    expect(results.every((result) => result.failures.length === 0)).toBe(true)
  })

  test('legitimate nesting within the limit works', async () => {
    const { hooks } = guarded(4)
    hooks.addAction('post:onPublish', async () => {
      await hooks.applyFilters('post:afterRender', '', context)
    })
    hooks.addFilter('post:afterRender', (html) => html)
    expect(await hooks.doAction('post:onPublish', event)).toEqual({ failures: [] })
  })
})

describe('scoped registrations', () => {
  test('tag callbacks with their plugin, and close removes all of them', async () => {
    const { hooks } = engineWithFailures()
    const scoped = hooks.scoped('seo')
    let seenPlugin: string | null = null
    scoped.api.addFilter('post:afterRender', (html, _ctx, call) => {
      seenPlugin = call.plugin
      return `${html}seo`
    })
    scoped.api.addAction('post:onPublish', () => {})
    hooks.addFilter('post:afterRender', (html) => `${html}core`)

    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('seocore')
    expect(seenPlugin === 'seo').toBe(true)

    scoped.close()

    expect(await hooks.applyFilters('post:afterRender', '', context)).toBe('core')
    expect(hooks.hasAction('post:onPublish')).toBe(false)
  })

  test('a closed scope refuses new registrations', () => {
    const { hooks } = engineWithFailures()
    const scoped = hooks.scoped('late')
    scoped.close()
    expect(() => scoped.api.addAction('post:onPublish', () => {})).toThrow('no longer active')
  })
})

describe('resilience', () => {
  test('a throwing error reporter does not break the request', async () => {
    const hooks = createHookEngine({
      onError: () => {
        throw new Error('logger down')
      },
    })
    hooks.addFilter('post:afterRender', () => {
      throw new Error('plugin bug')
    })
    expect(await hooks.applyFilters('post:afterRender', 'kept', context)).toBe('kept')
  })

  test('values holding functions pass through without failing the clone', async () => {
    const { hooks, failures } = engineWithFailures()
    const value = { render: () => 'x' }
    hooks.addFilter('post:afterRender', ((v: unknown) => v) as never)
    expect(await hooks.applyFilters('post:afterRender', value as never, context)).toBe(
      value as never,
    )
    expect(failures).toEqual([])
  })
})
