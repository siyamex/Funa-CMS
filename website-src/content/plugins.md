# Build a plugin

A plugin adds to Funa CMS without changing it: new kinds of content, fields, blocks, changes to what's
saved or shown, and panels in the admin. This guide builds one called **Events**, then shows how to
package a plugin so it can be uploaded.

You'll need the repository running locally and some TypeScript.

## How a plugin fits in

A plugin has two halves, and either can be left out:

| Half   | Made with           | Runs in        | Can add                                                                          |
| ------ | ------------------- | -------------- | -------------------------------------------------------------------------------- |
| Server | `definePlugin`      | The API server | Content types, taxonomies, fields, blocks, hooks, starter content                |
| Admin  | `defineAdminPlugin` | The browser    | Editor panels, toolbar buttons, dashboard widgets, settings tabs, block settings |

The plugins in `plugins/` (SEO, social sign-in and the three site presets) are complete examples.

## 1. Make the package

```
plugins/events/
├── package.json
├── tsconfig.json
└── src/
    ├── server.ts
    └── admin.tsx
```

```json
{
  "name": "@funa-cms/plugin-events",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": { "./server": "./src/server.ts", "./admin": "./src/admin.tsx" },
  "scripts": { "typecheck": "tsc --noEmit" },
  "dependencies": { "@funa-cms/core-sdk": "workspace:*" },
  "peerDependencies": { "react": "^19.0.0" },
  "devDependencies": { "@types/bun": "^1.4.4", "@types/react": "^19.3.0", "react": "^19.3.1" }
}
```

Copy `tsconfig.json` from `plugins/seo`.

## 2. The server half

```ts
// src/server.ts
import { definePlugin, html, SDK_API_VERSION, z } from '@funa-cms/core-sdk'

export const eventsPlugin = definePlugin({
  slug: 'events',
  name: 'Events',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup({ content, hooks }) {
    // A new kind of content, with its own list at /event/ and pages at /event/<slug>.
    content.registerPostType({
      slug: 'event',
      labels: { singular: 'Event', plural: 'Events' },
      supports: ['title', 'excerpt', 'featuredImage', 'revisions'],
      taxonomies: ['venue'],
      meta: { startsOn: z.iso.date().optional() },
      // What's still to come first, and lists show the event's date.
      archiveOrder: { by: 'upcoming', key: 'startsOn' },
      listDate: 'startsOn',
    })

    content.registerTaxonomy({
      slug: 'venue',
      name: 'Venue',
      hierarchical: true,
      postTypes: ['event'],
    })

    // Add the date under each event on the website. `html` escapes every value put into it.
    hooks.addFilter('post:afterRender', (rendered, { post }) => {
      const date = (post.meta as { startsOn?: string }).startsOn
      if (post.type !== 'event' || !date) return rendered
      return `${rendered}${html`<p class="event-date">On ${date}</p>`}`
    })
  },
})

export default eventsPlugin
```

## 3. The admin half

This adds a date box beside the editor, for events only.

```tsx
// src/admin.tsx
import { defineAdminPlugin } from '@funa-cms/core-sdk/admin'

export const eventsAdmin = defineAdminPlugin({
  slug: 'events',
  setup({ slots }) {
    slots.addFill('editor:sidebar', {
      id: 'event-date',
      meta: { title: 'Event date' },
      when: (props) => props.postType === 'event',
      component: ({ document }) => (
        <input
          type="date"
          aria-label="Event date"
          className="input input-sm w-full"
          value={typeof document.meta['startsOn'] === 'string' ? document.meta['startsOn'] : ''}
          disabled={!document.canEdit}
          onChange={(event) => document.setMeta('startsOn', event.target.value || undefined)}
        />
      ),
    })
  },
})
```

## 4. Add it to the site

Cloudflare Workers can't load code after deploying, so plugins that come with the site are listed in
it:

1. Add `"@funa-cms/plugin-events": "workspace:*"` to the dependencies of `apps/server/package.json`
   and `apps/admin/package.json`.
2. Add `eventsPlugin` to `installedPlugins` in `apps/server/src/plugins.ts`.
3. Add `eventsAdmin` to `installedAdminPlugins` in `apps/admin/src/plugins.ts`.
4. Run `bun install`, build the admin, restart the server, and turn the plugin on under **Plugins**.

A plugin that fails to start is left off and reported on that page. The site carries on without it.

## What a plugin can use

### Content

| Call                       | What it does                                                                   |
| -------------------------- | ------------------------------------------------------------------------------ |
| `content.registerPostType` | A new kind of content                                                          |
| `content.registerTaxonomy` | A way of grouping it                                                           |
| `content.extendPostMeta`   | Fields on a type the plugin doesn't own, such as `page`. Each must be optional |
| `content.registerBlock`    | A block in the page builder, drawn by your `render`                            |
| `content.registerStarter`  | Starter pages, terms and a menu, applied only when someone asks                |
| `content.registerByline`   | A field that replaces the author's name                                        |
| `content.registerAlerts`   | A term whose recent posts are shown as breaking news                           |

### Filters, which change a value

| Filter               | Changes                                |
| -------------------- | -------------------------------------- |
| `post:beforeSave`    | A post's content before it's saved     |
| `post:beforeRender`  | The document tree before it's drawn    |
| `post:afterRender`   | The finished HTML                      |
| `seo:metaTags`       | The page's head tags                   |
| `comment:beforeSave` | A comment before it's saved            |
| `media:beforeUpload` | An upload's name, alt text and caption |

### Actions, which tell you something happened

`post:onSave`, `post:onPublish`, `post:onSubmit`, `post:onUnpublish`, `post:onDelete`,
`media:onUpload`, `media:onDelete`, `settings:onChange`, `comment:onCreate` and
`comment:onStatusChange`.

```ts
hooks.addAction('post:onPublish', ({ post }) => {
  console.log(`Published: ${post.title}`)
})
```

### Places in the admin

`editor:sidebar`, `editor:toolbar`, `dashboard:widgets`, `settings:tabs` and `builder:blocks`. A
panel that throws is contained, so the rest of the admin keeps working.

## A page builder block

```ts
content.registerBlock({
  name: 'pricing', // its type is `<plugin>:pricing`
  label: 'Pricing',
  attrs: z.strictObject({ plan: z.string().min(1).max(40), price: z.number().int().min(0) }),
  render: ({ plan, price }) => html`<p class="plan">${plan} costs ${price}</p>`,
})
```

`render` runs whenever a post is drawn, so it must not wait on anything. Offer its settings in the
builder through the `builder:blocks` slot.

## Good habits

- Check input with the `z` the SDK exports.
- Use `html` for output. Only use `raw` on HTML your plugin wrote itself.
- Never delete content when the plugin is switched off.
- Prefer web standard APIs over `node:` modules, so the plugin also runs on Workers.

## Packaging a plugin for upload

A plugin's server half can also be uploaded under **Plugins** as a `.zip`, without rebuilding the
site. Turn installs on with `PLUGIN_UPLOADS=true`. Uploaded code has full access to the database and
files, so only do this if you trust every super admin.

```
events.zip
├── funa-plugin.json
└── server.js
```

```json
{
  "slug": "events",
  "name": "Events",
  "version": "1.0.0",
  "apiVersion": 1,
  "server": "server.js",
  "requires": { "platforms": ["bun"], "hooks": ["post:afterRender"] }
}
```

Bundle the server code into one file, leaving out what the site provides:

```sh
bun build src/server.ts --outfile server.js --target bun \
  --external @funa-cms/core-sdk --external @funa-cms/shared --external zod
```

The admin checks the package without running it, and each problem says what to change. The slug,
version and `apiVersion` must match the code, and the code needs a default export. Limits are 5 MB
zipped, 20 MB unpacked and 500 files. The
[packaging reference](https://github.com/siyamex/Funa-CMS/blob/main/docs/PLUGINS.md) lists every
field and check.
