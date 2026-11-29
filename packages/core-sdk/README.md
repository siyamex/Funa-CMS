# @funa-cms/core-sdk

The API for writing plugins, and the engine that runs them.

| Import                     | Use it for                                 | Runs on      |
| -------------------------- | ------------------------------------------ | ------------ |
| `@funa-cms/core-sdk`       | Hooks, post types, plugin definitions      | Server, edge |
| `@funa-cms/core-sdk/admin` | Registering admin panels                   | Browser      |
| `@funa-cms/core-sdk/react` | `<Slot>` and `<SlotProvider>` for the host | Browser      |

## Writing a plugin

```ts
import { definePlugin, HookAbortError } from '@funa-cms/core-sdk'
import { z } from 'zod'

export default definePlugin({
  slug: 'events',
  name: 'Events',
  version: '1.0.0',
  apiVersion: 1,
  options: z.object({ currency: z.string().default('USD') }),

  setup({ hooks, content, options }) {
    content.registerPostType({
      slug: 'event',
      labels: { singular: 'Event', plural: 'Events' },
      meta: { startsAt: z.iso.datetime() },
    })

    // Add fields to a post type you don't own. They must be optional.
    content.extendPostMeta('post', { relatedEventId: z.string().optional() })

    hooks.addFilter('post:beforeSave', (draft, { postType }) => {
      if (postType === 'event' && draft.slug === 'admin') {
        throw new HookAbortError('This address is reserved')
      }
      return draft
    })

    hooks.addAction('post:onPublish', async ({ post }, { signal }) => {
      await fetch('https://example.com/webhook', {
        method: 'POST',
        body: JSON.stringify({ id: post.id }),
        signal,
      })
    })
  },
})
```

Hooks and registrations made in `setup` are removed automatically if the plugin fails or is
deactivated. Use `teardown` only for anything else you opened.

## How hooks behave

- **Order:** lower priority runs first, and the default is 10. Ties keep registration order.
- **Filters** pass a value through each callback and must return it. Your callback gets a private copy,
  so you may change it directly. If you throw, your changes are discarded and the next filter runs.
- **Actions** all run, even if an earlier one fails. Use `deferAction` for work that shouldn't delay
  the response.
- **Contexts and payloads** are frozen, so writing to them throws.
- **Timeouts:** filters get 5 seconds and actions get 30. Pass `signal` to `fetch` so abandoned work
  stops.

### When a callback fails

| You want to                                     | Do this                               |
| ----------------------------------------------- | ------------------------------------- |
| Reject the operation, with a message for users  | `throw new HookAbortError('message')` |
| Stop the operation if your callback ever breaks | Register with `{ critical: true }`    |
| Anything else                                   | Any error is logged and skipped       |

Use `critical` for sanitizers and access checks, where skipping the callback would be unsafe.

`post:beforeSave` can't change `type`, `status` or `publishedAt`, so a filter can't publish a draft
that its author isn't allowed to publish.

`media:beforeUpload` runs before anything is stored. It sees the file's real type, size and
dimensions, and may change the file name, alt text and caption, but not the file itself. Throw
`HookAbortError` to refuse an upload, such as an image without alt text.

## Adding your own hooks

```ts
import type { FilterHook } from '@funa-cms/core-sdk'

declare module '@funa-cms/core-sdk' {
  interface FilterHooks {
    'events:ticketPrice': FilterHook<number, { eventId: string }>
  }
  interface ActionHooks {
    'events:onSoldOut': { eventId: string }
  }
}
```

## Admin panels

Admin code goes in a separate entry file, so servers never load React.

```tsx
import { defineAdminPlugin } from '@funa-cms/core-sdk/admin'

export default defineAdminPlugin({
  slug: 'events',
  setup({ slots }) {
    slots.addFill('editor:sidebar', {
      id: 'event-details',
      meta: { title: 'Event details' },
      when: ({ postType }) => postType === 'event',
      component: ({ postId }) => <p>Editing {postId}</p>,
    })
  },
})
```

The slots are `editor:sidebar`, `editor:toolbar`, `dashboard:widgets` and `settings:tabs`. A panel
that crashes disappears without affecting the rest of the admin.

`capability` on a fill only hides it from the UI. Your API routes must still check permissions.

## Limits

- Plugins run with full access to the process. The SDK isolates failures, not malicious code, so only
  install plugins you trust.
- A timeout can't interrupt a synchronous infinite loop, because that blocks the only thread.
- Filter values and contexts must be data. A value holding functions can't be copied, so it is passed
  by reference and a failed filter's changes to it won't be undone.
