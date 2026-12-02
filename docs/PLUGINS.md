# 🧩 Packaging a plugin for upload

Funa CMS plugins can come with the site's code (see the README's "Writing a plugin"), or be uploaded
under **Plugins** in the admin as a `.zip`. This guide is about the second: how to package a plugin so
it can be uploaded, and what the admin checks before installing it.

- [How uploading works](#how-uploading-works)
- [The package](#the-package)
- [funa-plugin.json](#funa-pluginjson)
- [The server code](#the-server-code)
- [What the check looks at](#what-the-check-looks-at)
- [Turning installs on](#turning-installs-on)

## How uploading works

1. A super admin chooses the `.zip` under **Plugins → Add a plugin** and presses **Check it**.
2. The server reads the package **without running any of it** and lists what it found: each check
   passes, is worth a look, or needs changing, and each problem says what to do about it. The admin
   adds checks against the active theme.
3. If nothing needs changing, and the server allows installs, **Install** puts it in place. Its code
   is loaded once to make sure it's the plugin the manifest describes; if not, nothing changes.
4. It's listed with the other plugins, marked **Uploaded**, and is turned on like any other. Uploading
   a newer version replaces it, keeping its settings; **Remove** turns it off and deletes its files.

## The package

A `.zip` with `funa-plugin.json` at the top, beside the server code. Zipping a folder works too: if
everything is in one folder, that folder is taken off.

```
contact-extras.zip
├── funa-plugin.json
└── server.js
```

Limits: 5 MB zipped, 20 MB unpacked, 500 files. Paths may use letters, digits, `_`, `.`, `-`, `/` and
spaces. Encrypted zips, Zip64, links and paths that climb out of the package (`../`) are refused.

## funa-plugin.json

```json
{
  "slug": "contact-extras",
  "name": "Contact extras",
  "version": "1.2.0",
  "description": "Adds a social card to every page.",
  "author": "Your name",
  "homepage": "https://example.com/contact-extras",
  "apiVersion": 1,
  "server": "server.js",
  "requires": {
    "plugins": [],
    "platforms": ["bun"],
    "hooks": ["seo:metaTags"],
    "theme": { "menus": ["footer"], "rtl": false, "categories": ["business", "agency"] }
  }
}
```

| Field                | Required | What it is                                                                                                                                            |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`               | Yes      | Its id: lower case, digits and single hyphens. The same as in its code                                                                                |
| `name`               | Yes      | The name people see                                                                                                                                   |
| `version`            | Yes      | Such as `1.0.0`. The same as in its code                                                                                                              |
| `apiVersion`         | Yes      | The plugin API it's built for: `SDK_API_VERSION` from `@funa-cms/core-sdk`                                                                            |
| `server`             | Yes      | The bundled server code, inside the package: a `.js` or `.mjs` file                                                                                   |
| `description`        | No       | One or two sentences, shown when it's checked                                                                                                         |
| `author`             | No       | Who made it                                                                                                                                           |
| `homepage`           | No       | An `https://` address                                                                                                                                 |
| `requires.plugins`   | No       | Other plugins it needs, by slug                                                                                                                       |
| `requires.platforms` | No       | `bun` (Bun and Docker), `workers` (Cloudflare Workers), or both. Default `bun`                                                                        |
| `requires.hooks`     | No       | The hooks it adds callbacks to                                                                                                                        |
| `requires.theme`     | No       | What it expects of the active theme: `menus` it puts links in, `rtl` if it lays things out right to left, and the `categories` of theme it's made for |

Fields the site doesn't know are refused, so a typo doesn't go unnoticed.

## The server code

One ES module whose default export is the plugin, made with `definePlugin`, with the same slug,
version and `apiVersion` as the manifest:

```ts
// src/server.ts
import { definePlugin, SDK_API_VERSION } from '@funa-cms/core-sdk'

export default definePlugin({
  slug: 'contact-extras',
  name: 'Contact extras',
  version: '1.2.0',
  apiVersion: SDK_API_VERSION,
  setup({ hooks }) {
    hooks.addFilter('seo:metaTags', (tags) => [
      ...tags,
      { kind: 'meta', attribute: 'name', key: 'twitter:site', content: '@example' },
    ])
  },
})
```

Bundle it into one file, leaving out the modules the site provides:

```sh
bun build src/server.ts --outfile server.js --target bun \
  --external @funa-cms/core-sdk --external @funa-cms/shared --external zod
```

The site provides `@funa-cms/core-sdk`, `@funa-cms/shared` and `zod`. Anything else the code imports
has to be bundled in, or be another file in the package. Use web standard APIs, such as `fetch` and
`crypto.subtle`, rather than `node:` modules, so the plugin can run everywhere.

## What the check looks at

| Check                                        | Fails when                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------ |
| The package                                  | It isn't a zip, or breaks the limits above                                           |
| funa-plugin.json                             | It's missing, isn't JSON, or a field is wrong (each field is named)                  |
| Plugin API                                   | `apiVersion` is older or newer than this site's                                      |
| Where it runs                                | `requires.platforms` doesn't include where this site runs                            |
| Server code                                  | The file named in `server` isn't in the package                                      |
| Modules it imports                           | It imports something that's neither in the package nor provided by the site          |
| Built-in modules                             | It imports `bun:` modules, or `node:` modules on Workers                             |
| What it exports                              | It has no default export                                                             |
| Hooks                                        | It uses a core hook this version doesn't have (another plugin's hooks are a warning) |
| Needs …                                      | A plugin in `requires.plugins` isn't installed (one that's off is a warning)         |
| Its slug                                     | A plugin with the same slug comes with the site's code                               |
| Menu locations, Right to left, Kind of theme | Warnings, when the active theme lacks what `requires.theme` asks for                 |

At install, its code is loaded once. If its default export isn't a plugin, or its slug, version or
`apiVersion` differ from the manifest, it isn't installed and the version before stays in use.

## Turning installs on

An uploaded plugin's code runs inside the site with full access to its database and files, exactly as
a plugin in the site's code does. So checking always works, but installing is off until whoever runs
the server turns it on:

```sh
PLUGIN_UPLOADS=true          # in the server's environment, then restart it
PLUGIN_DIR=./data/plugins    # where uploaded plugins are kept (the default)
```

Only turn it on if you trust everyone who is a super admin, as they're the only ones who can upload.
Uploaded plugins are kept on the server's disk, so with several servers behind a load balancer, add
the plugin to the site's code instead. Cloudflare Workers can't load code after it's deployed: there,
check the plugin in the admin, then add it to `apps/server/src/plugins.ts` and deploy.
