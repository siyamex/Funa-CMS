/**
 * Written the way a third-party plugin would be, importing by package name and adding its own hooks
 * through declaration merging. `tsc` compiling this file is itself part of the test.
 */
import { definePlugin, type FilterHook, HookAbortError } from '@funa-cms/core-sdk'
import { z } from 'zod'

declare module '@funa-cms/core-sdk' {
  interface FilterHooks {
    'events:ticketPrice': FilterHook<number, { eventId: string }>
  }
  interface ActionHooks {
    'events:onSoldOut': { eventId: string }
    'events:onReindex': undefined
  }
}

export const eventsPlugin = definePlugin({
  slug: 'events',
  name: 'Events',
  version: '1.0.0',
  apiVersion: 1,
  options: z.object({
    currency: z.string().length(3).default('USD'),
    maxCapacity: z.number().int().positive().default(100),
  }),
  setup({ hooks, content, options }) {
    // Types flow from the schema above without annotations.
    const currency: string = options.currency
    const capacity: number = options.maxCapacity

    content.registerPostType({
      slug: 'event',
      labels: { singular: 'Event', plural: 'Events' },
      meta: {
        startsAt: z.iso.datetime(),
        capacity: z.number().int().max(capacity).optional(),
      },
    })
    content.extendPostMeta('post', { relatedEventId: z.string().optional() })

    hooks.addFilter('post:beforeSave', (draft, { postType }) => {
      if (postType === 'event' && draft.slug === 'admin') {
        throw new HookAbortError('This address is reserved')
      }
      return draft
    })

    hooks.addFilter('seo:metaTags', (tags) => [
      ...tags,
      { kind: 'meta', attribute: 'name', key: 'currency', content: currency },
    ])

    hooks.addFilter('events:ticketPrice', (price, { eventId }) => (eventId === 'free' ? 0 : price))

    hooks.addAction('post:onPublish', async ({ post }, { signal }) => {
      if (post.type !== 'event') return
      await hooks.doAction('events:onSoldOut', { eventId: post.id })
      signal.throwIfAborted()
    })

    hooks.addAction('events:onReindex', () => {})
  },
})

// -------------------------------------------------------------------------------------------------
// Compile-time checks. Each `@ts-expect-error` fails the build if the marked line stops being an error.
// -------------------------------------------------------------------------------------------------

export function typeChecks(hooks: import('@funa-cms/core-sdk').HookEngine) {
  // @ts-expect-error unknown hook name
  hooks.addFilter('post:beforeSavee', (value: unknown) => value)
  // @ts-expect-error a filter must return the hook's value type
  hooks.addFilter('post:afterRender', () => 42)
  // @ts-expect-error a filter must return a value
  hooks.addFilter('post:afterRender', () => {})
  // @ts-expect-error drafts do not expose status, so plugins cannot publish through this filter
  hooks.addFilter('post:beforeSave', (draft) => ({ ...draft, status: draft.status }))
  hooks.addFilter('post:afterRender', (html, ctx) => {
    // @ts-expect-error context is read-only
    ctx.post = null as never
    return html
  })
  // @ts-expect-error actions are not filters
  hooks.addAction('post:afterRender', () => {})
  // @ts-expect-error wrong payload
  void hooks.doAction('events:onSoldOut', { eventId: 1 })
  // @ts-expect-error payload is required
  void hooks.doAction('events:onSoldOut')
  // @ts-expect-error context is required
  void hooks.applyFilters('events:ticketPrice', 1)

  // Hooks declared with an undefined payload take no argument.
  void hooks.doAction('events:onReindex')
  const price: Promise<number> = hooks.applyFilters('events:ticketPrice', 1, { eventId: 'e' })
  return price
}
