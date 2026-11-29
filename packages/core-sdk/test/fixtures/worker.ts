/** Runs inside real workerd through `test/runtime.test.ts`. Reports what it observed as JSON. */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Post } from '@funa-cms/db/schema'
import { emptyAstDoc } from '@funa-cms/shared'
import { z } from 'zod'
import {
  createContentRegistry,
  createCoreValidators,
  createHookEngine,
  createPluginHost,
  definePlugin,
  HookRecursionError,
  type PostContentDraft,
} from '../../src'

const silent = { info() {}, warn() {}, error() {} }

const shop = definePlugin({
  slug: 'shop',
  name: 'Shop',
  version: '1.0.0',
  apiVersion: 1,
  options: z.object({ currency: z.string().default('USD') }),
  setup({ hooks, content, options }) {
    content.registerPostType({
      slug: 'product',
      labels: { singular: 'Product', plural: 'Products' },
      meta: { price: z.number().positive() },
    })
    hooks.addFilter('seo:metaTags', (tags) => [
      ...tags,
      { kind: 'meta', attribute: 'name', key: 'currency', content: options.currency },
    ])
    hooks.addFilter('post:afterRender', (html) => `${html}<!-- shop -->`)
  },
})

const draft: PostContentDraft = {
  slug: 'مرحبا',
  title: 'Hello',
  excerpt: null,
  contentAst: { type: 'doc', content: [{ type: 'text', text: 'hi' }] },
  featuredImageId: null,
  locale: 'ar',
  direction: 'rtl',
  meta: { price: 10 },
}

const post = { id: 'p1', title: 'T', publishedAt: new Date(0) } as unknown as Post

export default {
  async fetch(_request: Request, _env: unknown, ctx: { waitUntil(work: Promise<unknown>): void }) {
    const failures: string[] = []
    const content = createContentRegistry()
    const hooks = createHookEngine({
      validators: createCoreValidators(content),
      asyncContext: new AsyncLocalStorage<number>(),
      maxDepth: 3,
      onError: (failure) => failures.push(failure.hook),
    })
    const host = createPluginHost({ hooks, content, createLogger: () => silent })
    const statuses = await host.load({
      installed: [shop],
      active: [{ slug: 'shop', options: { currency: 'BDT' } }],
    })

    const saving = {
      postType: 'product',
      postId: null,
      status: 'draft' as const,
      actor: null,
      previous: null,
    }

    hooks.addFilter('post:beforeSave', (value) => ({ ...value, title: `${value.title}!` }))
    const saved = await hooks.applyFilters('post:beforeSave', draft, saving)

    hooks.addFilter('post:beforeRender', () => '<p>raw</p>' as never)
    const rendered = await hooks.applyFilters('post:beforeRender', emptyAstDoc(), { post })

    let signalAborted = false
    hooks.addFilter(
      'post:afterRender',
      (_html, _context, call) => {
        call.signal.addEventListener('abort', () => {
          signalAborted = true
        })
        return new Promise<string>(() => {})
      },
      { timeoutMs: 20 },
    )
    const html = await hooks.applyFilters('post:afterRender', '<p>body</p>', { post })

    let frozen = false
    hooks.addAction('post:onSave', ({ post: current }) => {
      frozen = Object.isFrozen(current)
    })
    await hooks.doAction('post:onSave', { post, previous: null, actor: null })

    hooks.addAction('post:onPublish', async (payload) => {
      await hooks.doAction('post:onPublish', payload as never)
    })
    const recursion = await hooks
      .doAction('post:onPublish', { post, previous: null, actor: null })
      .catch((error: unknown) => error instanceof HookRecursionError)

    let deferredRan = false
    hooks.addAction('post:onDelete', async () => {
      deferredRan = true
    })
    const pending: Promise<unknown>[] = []
    hooks.deferAction(
      'post:onDelete',
      { post, actor: null },
      {
        waitUntil: (work) => {
          pending.push(work)
          ctx.waitUntil(work)
        },
      },
    )
    await Promise.all(pending)

    const tags = await hooks.applyFilters('seo:metaTags', [], {
      post: null,
      url: '/',
      locale: 'en',
      route: 'home',
    })

    return Response.json({
      statuses,
      title: saved.title,
      metaRejected: !content.metaSchemaFor('product').safeParse({ price: -1 }).success,
      astKept: rendered,
      html,
      signalAborted,
      frozen,
      recursion,
      deferredRan,
      tags,
      failures,
    })
  },
}
