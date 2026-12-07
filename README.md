<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.png" />
  <img src="docs/assets/logo.png" alt="Funa CMS: Create, Manage, Grow" width="480" />
</picture>

# Funa CMS

**The open-source CMS that keeps publishing free, without the baggage.**<br />
Self-hosted, typed end to end, with a drag-and-drop page builder, themes, plugins and a modern admin.

[![Checks](https://github.com/siyamex/Funa-CMS/actions/workflows/ci.yml/badge.svg)](https://github.com/siyamex/Funa-CMS/actions/workflows/ci.yml)
[![Licence: GPL v3 or later](https://img.shields.io/badge/licence-GPL--3.0--or--later-blue.svg)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Code of conduct](https://img.shields.io/badge/code%20of%20conduct-Contributor%20Covenant-ff69b4.svg)](CODE_OF_CONDUCT.md)

[![Bun](https://img.shields.io/badge/Bun-1.3+-000000?logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Hono](https://img.shields.io/badge/Hono-API-E36002?logo=hono&logoColor=white)](https://hono.dev)
[![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev)
[![Astro](https://img.shields.io/badge/Astro-themes-BC52EE?logo=astro&logoColor=white)](https://astro.build)
[![Drizzle](https://img.shields.io/badge/Drizzle-ORM-C5F74F?logo=drizzle&logoColor=black)](https://orm.drizzle.team)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](DEPLOYING.md)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)](DEPLOYING.md)

[Website](https://siyamex.github.io/Funa-CMS/) ·
[Download](https://github.com/siyamex/Funa-CMS/releases/latest) · [Features](#-features) · [Screenshots](#-screenshots) · [Quick start](#-quick-start) ·
[How it fits together](#-how-it-fits-together) · [Deploying](DEPLOYING.md) ·
[Plugins](#-writing-a-plugin) · [Contributing](CONTRIBUTING.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png" />
  <img src="docs/screenshots/dashboard-light.png" alt="The Funa CMS dashboard: counts of posts, pages, comments, messages, media and people, a twelve-week activity chart, and lists of drafts and comments waiting." width="100%" />
</picture>

</div>

## ✨ Why Funa CMS

Self-hosting, themes, plugins and a friendly admin, built on a modern, typed foundation:

|                    | Funa CMS                                                   |
| ------------------ | ---------------------------------------------------------- |
| **Content**        | A typed document tree, checked on every save               |
| **Data**           | Real tables and migrations, with Drizzle                   |
| **Speed**          | Tag-based page cache, cleared exactly when content changes |
| **Hosting**        | Bun, Docker, or Cloudflare Workers with D1 and R2          |
| **Databases**      | SQLite, libSQL/Turso, Cloudflare D1 or Postgres            |
| **Building pages** | Built in: sections, columns, styles per device, templates  |
| **Moving in**      | A WXR importer for posts, pages, media, menus and more     |

> [!NOTE]
> Funa CMS is young: 0.1.0 is its first release. It's well tested, but expect changes before 1.0. Feedback and pull requests are very welcome.

## 🧩 Features

<table>
<tr>
<td width="50%" valign="top">

**✍️ Writing and building**

- 🧱 **Drag-and-drop page builder**: sections, columns, buttons, galleries, embeds, maps, tabs,
  accordions, sliders and icons
- 📱 **Styles for each device**: desktop, tablet and phone, with animations on scroll
- 🧩 **Ready-made sections and page templates**, plus your own saved sections kept in sync
- 📰 **Templates for blog posts and archives**, built from the same elements
- 📨 **Forms with an inbox**: file uploads, spam trap, email notices
- 📝 **Revisions, autosave, scheduling** and private preview links

</td>
<td width="50%" valign="top">

**🌐 The website**

- 🎨 **Seven themes included** for a blog, a business, a portfolio, news, a shop, an agency and
  Dhivehi news, shown in a gallery with live thumbnails
- 🏛️ **Ready-made council, school and news sites**: switch on a preset, then apply its starter
  pages, groups and menu in English or Dhivehi, or [make the whole site with one command](docs/SITES.md)
- 🖌️ **A full-screen theme editor**: palettes, accent, fonts, text size, page width, spacing,
  corners, buttons and light or dark, previewed on the real site at desktop, tablet and phone widths,
  with undo and redo
- 🧭 **Your own header and footer**, built in the page builder
- 💬 **Comments** with moderation, threads and sign-in options
- 🔍 **Search, sitemaps, RSS and Open Graph** out of the box
- ⚡ **Fast by default**: cached pages, responsive images in modern formats
- 🌍 **Any language, left-to-right or right-to-left**

</td>
</tr>
<tr>
<td width="50%" valign="top">

**🛠️ Running a site**

- 🖥️ **A modern admin** in light and dark, with search (<kbd>Ctrl</kbd>+<kbd>K</kbd>), quick
  create and what's waiting at a glance
- 👥 **Roles and capabilities**: super admin, editor, author, contributor, subscriber
- 🔐 **Accounts**: invitations, password reset, email confirmation, and signing in with Google,
  GitHub, Microsoft, Facebook or Discord
- 🖼️ **Media library** with image variants, alt text and storage on disk, S3 or R2
- 📦 **Export and import** a whole site as one file

</td>
<td width="50%" valign="top">

**👩‍💻 For developers**

- 🔌 **Plugins** with hooks, filters, admin panels and their own blocks, from the site's code or
  uploaded as a `.zip` and checked first, with what to change when one doesn't fit
- 🧑‍🎨 **Themes in Astro**, with a shared kit of components
- 🧪 **Tested on every engine**: SQLite, D1 and Postgres, in CI
- 🧰 **One TypeScript codebase**, typed from the database to the admin
- 🚚 **WXR importer** for an existing blog's export
- ☁️ **Deploy anywhere**: your own server, Docker or Cloudflare Workers

</td>
</tr>
</table>

## 📸 Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/page-builder-light.png" alt="The page builder editing a page with sections and three columns." /><p align="center"><sub>🧱 The page builder</sub></p></td>
<td width="50%"><img src="docs/screenshots/site-home.png" alt="The public website in the Harbor theme, listing recent posts." /><p align="center"><sub>🌐 The website, in the Harbor theme</sub></p></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/posts-dark.png" alt="The posts list in the dark admin theme." /><p align="center"><sub>📰 Posts, in dark mode</sub></p></td>
<td width="50%"><img src="docs/screenshots/search-dark.png" alt="Search opened with Ctrl+K, finding posts as you type." /><p align="center"><sub>⌨️ Search everything with <kbd>Ctrl</kbd>+<kbd>K</kbd></sub></p></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/appearance-light.png" alt="The Theme page: themes, palettes and the site's own header and footer." /><p align="center"><sub>🎨 Themes and site style</sub></p></td>
<td width="50%">
<p align="center">
<img src="docs/screenshots/phone-dashboard-dark.png" alt="The dashboard on a phone, in dark mode." width="45%" />
&nbsp;
<img src="docs/screenshots/phone-menu-light.png" alt="The menu sliding in on a phone." width="45%" />
</p>
<p align="center"><sub>📱 Made for phones too</sub></p>
</td>
</tr>
</table>

<sub>The screenshots show a made-up demo site.</sub>

## 🚀 Quick start

Requires [Bun](https://bun.sh) 1.3 or newer.

```sh
git clone https://github.com/siyamex/Funa-CMS.git
cd Funa-CMS
bun install
cp .env.example .env               # then fill in AUTH_SECRET
bun run --filter @funa-cms/admin build
bun run --filter @funa-cms/site build
bun run --filter @funa-cms/site start    # the website, on port 4321
bun run --filter @funa-cms/server start  # in another terminal
```

The server creates a SQLite database at `data/site.db` and prints a one-time setup token. Open
http://localhost:3000/admin/ and enter it to create the first admin account. The website is at
http://localhost:3000/: the server answers the API, the admin and uploads itself, and passes every
other address to the website at `SITE_URL`.

To use another database, set `DATABASE_URL` in `.env`. Run `bun run check` for lint, typecheck, tests
and migration consistency. It runs one task at a time and needs about 2 GB of free memory, because the
Postgres tests use PGlite, which takes about 1.2 GB by itself.

> [!TIP]
> Prefer containers? `docker compose up` runs the server and the website together. See
> [DEPLOYING.md](DEPLOYING.md) for Docker, your own server, and Cloudflare Workers.

## 🗺️ How it fits together

```mermaid
flowchart LR
    visitor([🌍 Visitor]) --> server
    editor([✍️ Editor]) --> server
    subgraph server [Funa CMS server · Hono]
        api[REST API]
        adminapp[Admin app<br/>React 19]
        cache[(Page cache)]
    end
    server -- other addresses --> site[Website · Astro<br/>with the active theme]
    site -- reads content --> api
    api --> db[(SQLite · libSQL · D1 · Postgres)]
    api --> files[(Media · disk · S3 · R2)]
    plugins[[🔌 Plugins]] -. hooks and blocks .-> api
    plugins -. panels .-> adminapp
```

The server answers the API, the admin and uploads, and hands every other address to the website,
which draws it with the active theme. Pages are cached by tag and cleared exactly when what they show
changes.

## ☁️ Deploying

[DEPLOYING.md](DEPLOYING.md) covers running the site for real: on a server of your own with Bun
(services, a reverse proxy, upgrades), with Docker (`Dockerfile` and `compose.yaml` here, with SQLite or
Postgres), or on Cloudflare Workers with D1, R2 and Images. It also has the settings every deployment
needs, a checklist for going live, and backups.

## 📁 Layout

| Path                                                   | Purpose                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `packages/shared`                                      | Zod schemas, RBAC and types shared by every app                                                       |
| `packages/db`                                          | Drizzle schemas, migrations, driver adapters and seeder                                               |
| `packages/core-sdk`                                    | Hooks, plugin host, post type registry and admin slots. See its [README](packages/core-sdk/README.md) |
| `apps/server`                                          | The Hono API, for Bun, Docker and Cloudflare Workers. Also serves the built admin at `/admin/`        |
| `apps/admin`                                           | The admin: React 19, TanStack Router and Query, Tailwind and daisyUI                                  |
| `apps/site`                                            | The public website: Astro, rendering each address with the active theme                               |
| `themes/default`                                       | The theme a new site starts with                                                                      |
| `themes/harbor`, `folio`, `gazette`, `store`, `agency` | Five more themes to choose from under Theme                                                           |
| `themes/kit`                                           | Components every theme shares: menus, comments, search, pictures and more                             |
| `docs/`                                                | The logo and the screenshots in this README                                                           |
| `packages/wxr-import`                                  | Reads WXR export files and converts their content. The server writes it to the database               |

`plugins/` is added in a later phase.

## 🖥️ Working on the admin

```sh
bun run --filter @funa-cms/server dev     # the API on port 3000
bun run --filter @funa-cms/admin dev      # the admin on http://localhost:5173/admin/
```

Each post type gets a list and an editor. The editor is TipTap, offering exactly what the server's
renderer turns into HTML, and it saves the document as is. Drafts and posts awaiting review save
themselves a few seconds after each change. Published and scheduled posts save only when you press
Update, so visitors never see half an edit. If someone else saves the same post first, the editor says
so and lets you load their version or save yours over it; either way both stay in the history.

The media library takes uploads by button or drag and drop, edits alt text and captions, and is the picker for inserting images and choosing featured images. An inserted image uses its largest resized copy, which the default settings cap at 1920 pixels, so a camera original is never sent to readers. Contributors don't get the library, since they can't upload.

Moderators get a comment queue with bulk actions and replies. Editors manage categories, tags and custom taxonomies, and can see the user list. Super admins also manage users and roles, site settings (general, menus, comment rules, image sizes, cache) and which installed plugins run. Everyone can change their own name and password under Your profile. Plugins add their own settings tabs, dashboard widgets and editor panels through slots.

The dev server forwards `/api` and `/media` to the API, so the admin and the API share an origin as
they do in production. Add `http://localhost:5173` to `TRUSTED_ORIGINS`, because browsers still send
that as the Origin of each request. The admin follows the site's language and direction, so a site set
to a right-to-left language gets a right-to-left admin. Its tests render the real admin against the
real API in one process: `bun run --filter @funa-cms/admin test`.

## 🗄️ Changing the database schema

Tables are defined twice because Drizzle's builders are specific to a dialect:
`packages/db/src/schema/sqlite.ts` and `packages/db/src/schema/postgres.ts`.

1. Make the same change in both files. `test/parity.test.ts` fails if they differ.
2. Run `bun run db:generate` to create a migration for each dialect.
3. If drizzle-kit generates a SQLite migration that rebuilds a table, **don't ship it**. That happens
   for changes such as a new value in a `CHECK`. On D1, foreign keys can't be switched off, so the
   rebuild's `DROP TABLE` cascades and deletes every child row. `test/migrations.test.ts` fails on
   these. Write the migration by hand instead, and recreate the triggers from
   `0001_revisions_immutable.sql` if `revisions` is involved, because drizzle-kit doesn't track them.

## 🛡️ Super admins

The site always keeps at least one active super admin: the last one can't be demoted, banned or
deleted. On SQLite and D1 this holds even when two admins demote each other at the same moment. On
Postgres, a race that narrow could still leave none. If it happens, restore one directly in the
database: `UPDATE users SET role = 'super_admin' WHERE email = '...'`.

## 🔐 Accounts

With email set up (`MAIL_PROVIDER`), people look after their own passwords:

- **Forgot your password?** on the sign-in page emails a link to choose a new one. It works once, for
  24 hours, and choosing a new password signs the account out everywhere else. The answer is the same
  whether or not the address has an account, so nobody can use it to find out who does.
- **Invitations**: adding someone under Users emails them a link to choose their own password, so no
  administrator ever knows it. **Email a password link**, in anyone's details, sends one again, or
  gives people brought in by an import a way in.
- **Signing up**, where `ALLOW_REGISTRATION=true`, asks people to confirm their address first: they're
  emailed a link, and can't sign in until they've opened it. Trying to sign in sends a fresh one.

A request that names another site to go to afterwards is refused, and the links always lead to this
site's own pages, so a reset token can't be sent anywhere else. Each address can ask for five links an
hour. Without email, an administrator sets passwords under Users, and sign-ups, if open, aren't
confirmed.

### Signing in with another account

With the **Social sign-in** plugin on, the sign-in page offers **Continue with Google**, GitHub,
Microsoft, Facebook or Discord. Each service needs an app made in its developer console, and that
app's keys go in the server's environment (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and so on), never
in the database. The plugin's tab under Settings says which keys are missing and gives the address to
paste into the service. [The guide](docs/SOCIAL-SIGN-IN.md) walks through each one.

- Someone new gets an account only where sign-ups are open (`ALLOW_REGISTRATION=true`), as with email.
- Someone who already has an account is signed in to it when the service has confirmed the address is
  theirs. Otherwise they're asked to sign in with their password and connect the service from their
  profile, so nobody can claim an account by making a service account with its address.
- Under **Your profile**, anyone can connect or disconnect services. Someone who only ever signed in
  with a service can add a password with **Forgot your password?**

## 🖼️ Media

Uploads go to `POST /api/media` as `multipart/form-data`, with one `file` field and optional `altText`
and `caption`. Files are served from `/media/...`, or from `MEDIA_PUBLIC_URL` when a CDN or a public
bucket is in front.

| Where it runs | Storage                                     | Resized copies                        |
| ------------- | ------------------------------------------- | ------------------------------------- |
| Bun or Docker | Local disk (`MEDIA_DIR`), or any S3 service | sharp                                 |
| Workers       | The `MEDIA_BUCKET` R2 binding, or S3        | The `IMAGES` binding (Images, billed) |

Each image gets WebP and AVIF copies at the widths in the `media.images` setting, never wider than
the original. The original stays as uploaded, except that JPEGs lose their EXIF, XMP and IPTC data,
which is where phones record the location. That's done without re-encoding, and the orientation is
kept.

A file's type is read from its contents. The name and the type the browser sends are ignored.
Accepted types: JPEG, PNG, GIF, WebP, AVIF, MP4, WebM, MP3, M4A, Ogg, WAV and PDF. SVG and HTML are
refused, because both can carry scripts. Served files have a sandboxing Content-Security-Policy, so a
misidentified file still can't run anything.

Things to know:

- **Animated images** (GIF, animated WebP, PNG and AVIF) get no copies, because resizing would freeze
  them. Every GIF counts as animated.
- **Deleting** removes the files right away, but CDNs may keep serving cached copies for up to a
  year, because media URLs never change. Purge the CDN if a file must disappear at once.
- **Switching storage** doesn't move existing files. Copy them to the new storage, keeping their
  keys, before switching.
- **Metadata** is only removed from JPEG originals. The rare PNG, WebP or AVIF with embedded EXIF keeps
  it.

## ⚡ Caching

Public reads are cached: posts (single, by address and in lists), a post's terms and comments,
taxonomies and terms, author bylines and public settings. A cached response is never stale, because
each one records the versions of the tags it depends on, such as `post:<id>` or `terms`, and every
change moves its tags on in the same database write. Each cache hit costs one small database read to
check those versions.

| Where it runs | Store                                                                 |
| ------------- | --------------------------------------------------------------------- |
| Bun or Docker | Memory, or Redis when `REDIS_URL` is set, for replicas to share       |
| Workers       | A `CACHE` KV binding if there is one, otherwise each isolate's memory |

Signed-in requests are never cached, because what someone sees depends on their role. Responses carry
an ETag with `Cache-Control: public, no-cache`, so browsers and CDNs keep a copy but check it with
every use, which costs a 304. Super admins can empty the cache with `POST /api/cache/purge`, after
changing the database by hand.

Saving a draft doesn't touch the cache, because visitors can't see drafts. Some changes clear a wide
area: renaming a term clears everything that shows terms, and deleting a user or an image clears every
cached post, since a post's cached copy can't say in advance who wrote it or which image it shows.

## 🎨 The website and themes

The website is an Astro app in `apps/site`. For each address it asks the API one question,
`GET /api/site/page?path=/2025/03/hello`, and gets back everything a theme needs: the site's details,
its menus with real links, and what's at that address, which is a post, a page, a list of posts or
nothing. The theme turns that into HTML. Only published content is ever included. The answer is
cached like any other public read and cleared by any change it could show.

| Address            | What's there                                                      |
| ------------------ | ----------------------------------------------------------------- |
| `/`                | The latest posts                                                  |
| `/2025/03/hello`   | A post, by the year and month it was published (UTC) and its slug |
| `/about/team`      | A page, under its parent pages                                    |
| `/book/dune`       | An entry of a custom post type                                    |
| `/book/`           | The post type's archive, when it has one                          |
| `/category/travel` | A category or tag, or a term of any taxonomy, with its posts      |
| `/author/<id>`     | An author's posts                                                 |
| `.../page/2`       | Later pages of any list                                           |

Any other spelling of an address, such as different capitals, a trailing slash or an old month,
redirects permanently to the right one, keeping the query string. Renaming or moving a parent page
moves its children with it. A top-level page can't take a slug the site already uses for something
else, such as `author`, `category`, `feed` or a post type's name.

Readers' requests go through the API server, which forwards everything that isn't `/api`, `/admin` or
`/media` to the website at `SITE_URL`. One address serves it all, so the admin's session cookie and
uploads stay on the site's own origin. Without `SITE_URL`, those addresses are 404s. The website finds
the API at `API_URL`, which defaults to `http://127.0.0.1:3000`. If the API can't be reached, readers
get a plain "temporarily unavailable" page with a 503, which tells search engines to come back later.

To work on a theme, run the API as usual and `bun run --filter @funa-cms/site dev`, then browse
http://localhost:4321/ directly, so changes show as you save.

### Comments

Posts show their approved comments as threads, oldest first, 50 threads to a page (`?cpage=2`). A
reply whose parent is held or marked as spam is shown as a thread of its own rather than hidden. Replies
nest up to eight deep; past that, comments have no Reply link. Commenters' names and links are shown,
their email addresses never.

The comment form is a plain HTML form that posts to `POST /api/comments/form`, so it works without
JavaScript. The server answers with a redirect back to the post, carrying what happened for the theme
to show: `?comment=pending`, `?comment=approved#comment-<id>` (on the right page of comments), or
`?comment_error=<code>` with the reply target kept. Where scripts run, the form's script sends the same
request asking for JSON, so a problem shows beside the form without losing what was typed, and a
signed-in reader isn't asked for a name and email. Bots that fill the hidden `website` field get the
same answer as everyone else, and nothing is saved. When the site requires signing in to comment, the
form links to `/admin/sign-in?return=<post>`, which brings the reader back afterwards.

Images inserted from the media library are written as `<picture>` elements with a `<source>` for each
format the server made copies in, so browsers download a size and format that suits them. The admin
links each published post to its page on the site, and shows where a draft will be once published.

Deleting a page moves the pages under it to the top level. If one of them would then share an address
with another page, or with one the site already uses, the delete is refused until it is renamed or
moved.

### Search engines and feeds

Each page's `<head>` is worked out by the server and sent with the page as `head`: the title,
description, robots, canonical address, OpenGraph and Twitter tags, feed links and JSON-LD
(`WebSite`, `BlogPosting` or `WebPage`). A post's SEO settings in the editor override its title,
description and canonical address, can keep it out of search, and can choose the image shown when
it's shared; otherwise that's the featured image, as a WebP or JPEG copy close to 1200 pixels wide.
Plugins change any of it with the `seo:metaTags` filter. Absolute addresses use the site address
from Settings, which setup sets to `BASE_URL`.

The server answers these itself, ahead of the website, so they work the same whatever the theme:

| Address                 | What it is                                                         |
| ----------------------- | ------------------------------------------------------------------ |
| `/feed`                 | RSS for the latest 20 blog posts, with full content                |
| `/category/travel/feed` | RSS for a category, tag or any term, including its children        |
| `/author/<id>/feed`     | RSS for an author's blog posts                                     |
| `/sitemap.xml`          | The sitemap index, with a file per post type, taxonomy and authors |
| `/robots.txt`           | Keeps crawlers out of `/admin/` and `/api/`, and names the sitemap |

Sitemaps leave out posts marked noindex and posts whose canonical address is elsewhere, and list
only terms and authors with published posts. All of these are cached and cleared like any other
public read. "Ask search engines not to index this site", under Settings, General, makes every page
noindex, makes robots.txt disallow everything, and removes the sitemap.

**Site icon**, also under Settings, General, is an image from the media library (PNG, JPEG, WebP or
GIF; ideally a square PNG of 180 pixels or more, and the admin says when it isn't). Every page names it
for browser tabs, and PNG or JPEG ones for phones' home screens too, whatever the theme. `/favicon.ico`
redirects to it, or, with none chosen, answers 204, so browsers don't log a missing file.

### Themes that come with it

| Theme        | For                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------- |
| Default      | Plain, readable writing in any language                                                  |
| Harbor       | A business or product: sticky header, bold page headings, news in cards, a dark footer   |
| Folio        | A portfolio: quiet type, work as image tiles, each piece shown large                     |
| Gazette      | A magazine or news site: a masthead with the date, a lead story above a grid             |
| Dhivehi News | A news site in Dhivehi: right to left and in Thaana throughout, with its own Thaana font |
| Store        | A shop or catalogue: a banner, picture-first product cards, a two-column product page    |
| Agency       | A studio: a bold statement, numbered work tiles, case studies, a “let’s talk” footer     |

**Theme** in the admin shows every theme with a live thumbnail of your site in it, the one in use
first, with filters by kind. **Preview** tries one without changing the site; **Activate** puts it in
use, after asking. **Customize** opens the theme editor full screen, with the real site in the
middle at desktop, tablet or phone width and three tabs beside it. **Sections** lists the page:
the home page's sections to drag into order, hide, add and fill in, and what the header, footer and
posts show; any part of the preview can be clicked to edit it. **Styles** has the theme, colours,
fonts, and spacing and shape; **Settings** the site's name and logo, its direction, the header and
footer builder and custom CSS. There you choose a palette, an accent (from ready-made
swatches or any colour), a font pairing, and for any theme the text size, page width, spacing,
corners, button shape, and whether the site follows the visitor's device or is always light or
always dark. Each starts as the theme's own; every change shows at once, can be undone and redone,
and reaches visitors only when it's saved. Most palettes have a dark version for readers whose device
prefers dark. Fonts are ones readers' devices already have, or, like Dhivehi News's Thaana font, come with the
theme and are served by the site itself, so pages load nothing from font services.
Pages built in sections take the theme's palette too, and get the page's whole width.

### Layout blocks

Content can be laid out in sections, columns, buttons, spacers, galleries and YouTube or Vimeo videos.
Each setting is a choice from a fixed list, or a colour as `#rrggbb`, so a page can't carry styles or
scripts of its own. Their styles are in `@funa-cms/core-sdk/blocks.css`, which every theme loads,
and take the theme's colours through `--of-*` variables. Columns stack by the space they have, through
container queries, rather than by the screen's width.

A theme can tune the scales an element's own styles choose from, by setting these on `:root`:
`--of-space-*` for spacing (`xsmall` to `xxlarge`), `--of-text-*` for sizes (`xsmall` to `huge`),
`--of-radius-*`, `--of-shadow-*`, `--of-measure-*` for widths (`narrow`, `medium`, `wide`), and
`--of-font-heading`, `--of-font-body` and `--of-font-mono`. A style the author chose for one element
wins over a theme's general rules, such as one for every heading in an article.

The Theme page's layout choices reach every theme the same way: `--of-font-scale`,
`--of-width-scale` and `--of-space-scale` to multiply sizes by, and `--of-radius*` and
`--of-button-radius` for shapes. A theme that builds its widths, spacing and corners from them
supports every choice; [the theme guide](docs/THEMES.md#6-honour-the-theme-pages-layout-choices)
shows how.

### The page builder

> 🆕 A new full-screen visual editor is available in beta, beside the page builder.
> [The editor guide](docs/EDITOR.md) says how to turn it on.

Any post or page can be laid out visually: press **Design** above its content. Drag elements from the
left onto the page (sections, columns, headings, text, lists, quotes, images, galleries, buttons,
videos, space and dividers), or click one to add it after what's selected. Drag anything by its
handle to move it, into another column or section too. The settings on the right have three tabs:

- **Content**: what the element is and holds. A section's width, height and alignment; a row's number
  of columns and their widths; a button's label, link and style; an image; a video's address. Text is
  typed straight onto the page.
- **Style**: how it looks. Spacing above, below and inside it; text and background colours; font,
  size, weight, line height, letter spacing and case; border, corners and shadow; how wide it may go
  and where it sits. A section's background (a palette colour, a colour of your own or an image under
  a shade) and its space above and below are here too.
- **Settings**: which devices show it, and a section's anchor.

Preview at desktop, tablet and phone widths; undo and redo with the buttons or Ctrl+Z and
Ctrl+Shift+Z.

It saves through the same editor as text, so drafts autosave, revisions are kept, and publishing,
scheduling and conflicts work as for any post. **Write** switches to the text editor, which keeps
every section and setting. The canvas shows the active theme's colours and fonts, and uses the same
renderer and styles as the website, so it looks as the page will.

#### Styles for each device

The Style tab changes the device previewed. Desktop styles are every device's; preview a tablet and a
change there is for tablets and phones, over desktop's; preview a phone and it's for phones alone. A
style a device hasn't changed says what it inherits, such as "As tablet: Large", and **Clear phone
styles** takes a device back to inheriting everything. Every style is a name from a short list, or a
colour as a palette colour or `#rrggbb`, never CSS, so a page restyled by another theme stays in
proportion. The Style tab says so when a text colour and its background contrast too little to read,
as WCAG measures it.

On the site, desktop's styles apply everywhere, a tablet's below 64rem and a phone's below 48rem.
An element hidden on a device isn't shown at that width. In the builder it stays on the page, faded
and striped, so it can be found and shown again.

#### Several at once, and copying between pages

Shift- or Ctrl-click elements, on the page or in the outline, to pick several. A style changed then
changes for all of them, and one they don't share shows as **Mixed**; they can also be hidden,
duplicated, copied or deleted together. **Copy** keeps elements to paste on any page of the site, in
any tab of the same browser; **Paste** puts them after what's picked, and **Paste style** gives what's
picked the copied element's styles, as far as each kind of element can show them.

For keyboard users: the outline on the left lists every element to select; drag handles move with
Space and the arrow keys; Alt+Up and Alt+Down move the selected element, Ctrl+D duplicates, Ctrl+C
copies, Ctrl+V pastes, Ctrl+Alt+V pastes a style, and Delete removes. The settings' tabs move with the
arrow keys.

#### The blog's own post and list pages

Under Theme, Header & footer, **Build your own post page** and **Build your own list page** design the
blog's pages once, in the page builder, for every post and list to use:

- **Post page**: shown with the site's newest post while it's built. Its elements are the post's
  **title**, **details** (date, last change, author and reading time, each optional), **featured
  image**, **content**, **categories and tags**, a **table of contents** linking to its headings, links
  to **share** it on X, Facebook, LinkedIn, Bluesky, WhatsApp or by email, and **related posts**:
  others sharing a category or tag, or the latest for a post with neither.
- **List page**: for the home page's list of posts and every category's, tag's, author's and search's.
  Its elements are the list's **title**, **the posts** as cards or a list, and **page links**.

Every page can also show a **search box**, and a header, footer or template the **latest posts**.
These are drawn each time a page is, with the post or list in view. A post laid out in sections of its
own, and every page, keeps its own look; and a post's saved content, as feeds and the API give it, is
unchanged. Until one's in use, the theme's own post and list pages show.

**Search** lives at `/search/<words>`, and a search box sends readers there. It finds published
posts and pages by their title, excerpt and words, case aside, a page at a time; search pages are kept
out of search engines. Themes get the results as a `search` route, drawn by their `archive` template.
It reads each post's words as plain text, kept beside the post whenever it's saved (in `post_search`),
so a class name, an address or an HTML element's code never matches, and `&` is `&` rather than
`&amp;`. Posts saved before the words were kept are searched in their HTML until the scheduler, which
writes 200 a run, has caught up.

#### Ready-made sections, templates and saved sections

The builder's left panel has three tabs. **Elements** are single pieces. **Sections** are ready-made
sections, shown small in the theme's look: a hero, features, text and image, numbers, testimonials,
team, pricing, questions, a call to action and contact. Drag one onto the page, or click it to add it
after what's picked. They're made of ordinary elements with words to replace, so every part of them
can be changed.

**Templates**, above the page, starts it from a landing page, about, services or contact page, in
place of what's on it; Undo brings the page back.

**Save as a section…**, with one or more sections picked, keeps them to use again, under a name, in
the **Saved** tab and under Saved sections in the admin's menu:

- **As copies**: each page gets its own, to change as it likes.
- **Kept in sync**: the page holds the saved section itself, drawn as it's saved. Change it once, under
  Saved sections, and every page using it changes too, its feeds and API included. **Make it this
  page's own copy** turns one back into the page's own sections.

Saving sections is for people who may publish, since a section kept in sync shows on other people's
pages. A saved section can't hold another kept in sync, and can't be deleted while a page shows it;
the refusal names the pages. One set back to a draft, or archived, stops showing wherever it's used,
and its form stops taking answers, until it's published again; the builder still shows it, saying
the site doesn't.

#### Forms

A **Form** starts as a contact form: a name, an email address and a message. Pick it to name it for the
inbox, change its button and its thanks, and add questions: a short or long answer, an email address,
a phone number, a number, a date, a dropdown, one of several, any of several, a tick box, or a file.
Each question can be needed, with a hint in the box and help under it; the choices are written one a
line.

A form's questions are kept in the page, so what the site accepts is what the published page asks:
answers to questions it doesn't ask are dropped, and choices must be the form's own. Each answer is
checked on the server, so an email address must be one, a date a real date, and so on; with the site's
script, what needs another look says so by its question, and the first gets the focus. Without a
script the form still works: it posts, and the reader comes back to the page at its thanks, or at a
note that something needs another look.

Files can be pictures (JPEG, PNG, WebP, GIF) or PDFs up to 10 MB, five at most, and are judged by what
they are, not what they're called. They're kept with uploads but under `forms/`, which the public
`/media/` route never serves; only the inbox can download them. (A bucket made public through
`MEDIA_PUBLIC_URL` would serve them to anyone holding their long random addresses.)

Bots are turned away by a field people never see, which looks like an ordinary field to them, and
each address can send ten in a quarter of an hour.

**Forms**, in the admin's menu, is the inbox, for editors and super admins: each form with how many are
new, opened as read, marked unread or as spam, deleted with their files, or downloaded as a
spreadsheet (CSV, with nothing a spreadsheet would run as a formula). Each one can also be emailed to
an address chosen there, replying to whoever sent it, once the server can send email: set
`MAIL_PROVIDER` to `resend` or `postmark` with `MAIL_API_KEY` and `MAIL_FROM`, or `log` to try it.

A copied or duplicated form is a new form, so what's sent with each is kept apart; a form in a saved
section kept in sync is one form wherever it shows.

#### Interactive elements

- **Tabs**: content under named tabs. Name each tab in its settings; **Add a tab** makes another, up
  to 12.
- **Accordion**: questions or titles that open to show what's under them, such as an FAQ. It can keep
  one open at a time, and any item can start open.
- **Slider**: images one at a time, with buttons to move between them and swiping on phones, in a wide,
  standard or square shape. It never moves by itself.
- **Gallery lightbox**: a gallery can show an image over the page when it's clicked, with arrows to
  step through the rest and Escape to close.
- **Icon**: one of 38 simple drawings in the text's colour, in four sizes. Give it a meaning for screen
  readers, or leave that empty for decoration.
- **Social links**: links to 16 kinds of place (Instagram, YouTube, Mastodon, email, a feed and
  more), each shown by its mark and named for screen readers, plain or in circles.
- **Map**: a place from OpenStreetMap, which needs no account and sets no cookies. Paste coordinates,
  or a link to the place on OpenStreetMap or Google Maps, and its zoom comes with it.
- **Audio**: a recording from the media library or a web address, with the browser's own player.

Every one of them works without scripts: tabs read as headed sections, accordions are the browser's
own `<details>`, the slider scrolls and snaps, and gallery images are links to themselves. A small
script, `@funa-cms/core-sdk/blocks-client`, which themes load once with `BlockScripts` from the
theme kit, makes them tabs, a slider with buttons and a lightbox, following the WAI-ARIA patterns:
arrow keys move between tabs, right-to-left pages flip the arrows, and smooth scrolling is left out
for readers who ask for less motion.

#### The site's own header and footer

Under Theme, Header & footer, **Build your own header** (or footer) starts one in the page builder,
with the site's title beside its main menu, or its footer menu above a copyright line. A header or
footer also offers three elements of the site's own:

- **Site title**, linking to the home page, with the tagline under it if asked;
- **Menu**, any of the menus kept under Settings, Menus, along a line or one under another, with its
  current page marked;
- **Copyright**, © this year and the site's title, then words of your own.

These are drawn each time a page is, so they follow the settings: rename the site or change a menu, and
every page shows it. Only a header or footer can hold them; pasted into a page, they're left out.

A header or footer is a post of the built-in `part` type, with the slug `header` or `footer`, so it has
revisions and autosave like any other. While it's a draft the theme's own shows; **Use this header**
publishes it, and it replaces the theme's on every page; **Use the theme's instead** takes it back to
a draft. Only people who manage the theme can change them. A preview link (below) shows a draft
header on the site before it's in use.

#### Seeing it before it's saved

The Theme page shows the real website beside the theme, palette, accent, fonts and layout being chosen, before
they're saved, at desktop, tablet and phone widths. The server signs the look for half an hour, and the
website shows it to whoever holds that signed address, so the preview is exactly what visitors would
see. Links followed inside it keep the look.

**Share a preview**, in the editor of anything not yet published, makes a private link, such as
`https://example.com/?preview=…`, that shows the post as last saved, as the site will show it, to
anyone holding it, without signing in. A link lasts a day, a week or a month, and **Stop sharing**
ends it at once; a post can have ten at a time. Previews are never cached, and tell search engines to
leave them alone. A theme can show that a page is a preview with `PreviewBar` from the theme kit.

#### A page as the home page

Under Settings, General, the front page can show the latest posts or one of the site's pages, such as
one built in the page builder. That page then lives at `/`, its own address redirects there, and menus
and the sitemap link to `/`. A **posts page** then lists the posts, a page at a time, at its own
address. A chosen page counts once it's published, so the front page is never blank.

#### Coming into view

Any element can come into view as the reader scrolls to it, under its **Settings**: fading in, rising
into place or growing into place. Each comes in once. Copying an element's style copies this too. It
needs the site's script, which hides only what's out of view and only once it has started, so without
it everything is simply there; what's already on screen when the page opens is never hidden first.
Readers who ask their device for less motion see everything as it is, and so does anything printed.

#### Your own code

For super admins only, as code can change or run anything on a page:

- **Custom CSS** for the whole site, in the theme editor’s CSS panel, and for one page or post, in its
  editor. The site's comes after the theme's styles on every page, and a page's after the site's, so
  each wins over the theme's rules as specific as its own. Themes put it first in `<body>` with
  `CustomCss` from the theme kit, since Astro writes their stylesheets at the end of `<head>`. Nothing
  in it can end its `<style>` element: every `<` is written as CSS's own escape for it.
- **An HTML element**, in the page builder, for code of your own, such as a booking widget. It runs
  on the site in a sandboxed frame with an origin of its own: its scripts run, its links and forms
  work, but it can't read the page around it, its cookies or who's signed in, or change the page. A
  frame can't size itself, so the element says how tall it is, from 40 to 2000 pixels, and what it is,
  for screen readers. The builder shows the code rather than running it.

Anyone else who can edit the page sees the code, read-only, and can still move an HTML element or take
it away, or take a page's CSS away; the server refuses a save that adds or changes code from anyone
without the `code.manage` capability, including restoring an older version that had code since
removed.

### Writing a theme

> 📘 **[The theme guide](docs/THEMES.md)** walks through building one step by step, from a copy of an
> included theme to palettes, the Theme page's layout choices and tests. The essentials:

A theme is a package whose default export is `defineTheme` from `@funa-cms/core-sdk`, with Astro
components as templates. Each template gets `{ page, route }`, typed as `TemplateProps`:

```ts
import { defineTheme } from '@funa-cms/core-sdk'
import Index from './templates/Index.astro'
import Single from './templates/Single.astro'

export default defineTheme({
  slug: 'my-theme',
  name: 'My theme',
  version: '1.0.0',
  menus: { primary: 'Main menu' },
  templates: { index: Index, single: Single },
})
```

Give it palettes and font pairings with `style: { palettes, fonts }`, and render the site's choice with
`ThemeStyle` from `@funa-cms/theme-kit`, which writes it as `--of-color-*` and `--theme-*`
variables on `:root`. The kit also has the head tags, menus, pictures, paging and the whole comments
area, with `kit.css` to style them in any palette, so a new theme only lays out its own pages.

Put `BlockScripts` from the kit once in a layout, so tabs, sliders and lightboxes work as such.

A list page the site built comes as `page.parts.main`: show it in `<main>` in place of the theme's
own list, as the kit's layouts do. A post drawn in the site's post template comes with `templated:
true` and `designed: true`, its `contentHtml` the whole post, title included, so show nothing else of
it. Search results are a `search` route with the `query`; `SearchForm` from the kit is a search box.

Show the site's own header and footer where it built them: `page.parts.header` and
`page.parts.footer` are HTML from the server, or null to use the theme's. `SitePart` from the kit puts
one in a `<header>` or `<footer>`:

```astro
{page.parts.header ? <SitePart part="header" html={page.parts.header} /> : <header>…</header>}
```

Only `index` is required. For each address the most specific template the theme has is used:

| Route            | Templates tried, in order                                                           |
| ---------------- | ----------------------------------------------------------------------------------- |
| Home             | `home`, `index`                                                                     |
| Post             | `single-{type}-{slug}`, `single-{type}`, `single`, `singular`, `index`              |
| Page             | `page-{slug}`, `page`, `singular`, `index`                                          |
| Category or tag  | `category-{slug}` or `tag-{slug}`, `category` or `tag`, `archive`, `index`          |
| Other taxonomies | `taxonomy-{taxonomy}-{term}`, `taxonomy-{taxonomy}`, `taxonomy`, `archive`, `index` |
| Author           | `author`, `archive`, `index`                                                        |
| Post type        | `archive-{type}`, `archive`, `index`                                                |
| Not found        | `404`, `index`                                                                      |

The SDK has helpers for templates: `pagination` for page links, `imageSources` for `<picture>`
sources from an image's resized copies, `formatDate` in the site's language and time zone, and
`pageLanguage`. Pages take the site's language and direction, and a post written in another language
gets its own on its `<article>`. Write CSS with logical properties, such as `margin-inline-start`
rather than `margin-left`, and right-to-left sites need nothing more, as the default theme shows.

Install a theme by adding it to `apps/site/package.json` and listing it in `apps/site/src/themes.ts`,
then rebuild the website. Choose it under Theme: the admin asks the website which themes
are installed (at `/funa-cms-themes.json`), and the menus editor then offers the theme's menu
locations by their labels. If the site names a theme that isn't installed, it uses the default theme,
and the Theme page says so. The server checks at compile time that what it sends matches the SDK's `ThemePage` types,
so a theme written against them can't drift from the API. `bun run --filter @funa-cms/site
typecheck` checks the `.astro` files with `astro check`, which needs TypeScript 6 for now, so the site
pins it.

## 🔌 Writing a plugin

A plugin has two halves, both from `@funa-cms/core-sdk`: `definePlugin` for the server and
`defineAdminPlugin` (from `@funa-cms/core-sdk/admin`) for the admin. Workers can't load code at
runtime, so each is listed where it's built, in `apps/server/src/plugins.ts` (`installedPlugins`) and
`apps/admin/src/plugins.ts` (`installedAdminPlugins`), and switched on under **Plugins** in the admin.
A plugin that fails to start is left off and reported there, and the site carries on without it.

> 📦 **Uploading a plugin.** A plugin's server half can also be uploaded under **Plugins** as a `.zip`
> with a `funa-plugin.json` manifest. It's checked without being run, against this site's plugin API,
> where the site runs, the modules it imports, the hooks and plugins it needs and the active theme,
> and each problem says what to change. Installing uploads is off unless `PLUGIN_UPLOADS=true`.
> [The packaging guide](docs/PLUGINS.md) has the details.

### Plugins that come with it

| Plugin                                        | What it does                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Social sign-in** (`plugins/social-sign-in`) | **Continue with** Google, GitHub, Microsoft, Facebook or Discord on the sign-in page, chosen under Settings › Social sign-in, which also says which keys each still needs and where to make them. Accounts connect from the profile. See [Signing in with another account](#signing-in-with-another-account)                            |
| **SEO** (`plugins/seo`)                       | Title style and separator, a default sharing image, the site's X handle, verification codes for search consoles, who's behind the site for search engines, and lists to keep out of results, under Settings › SEO. Beside each post and page, an **SEO check**: a focus keyphrase, a score, a search result preview, and what to change |

Turn one on under **Plugins**. Each is also a worked example of a plugin with both halves.

The server half's `setup` gets `hooks`, for actions and filters, and `content`, which can register post
types and taxonomies, add fields of its own to a post type's `meta` with `extendPostMeta`, and add
blocks to the page builder with `registerBlock`. `auth.enableSocialSignIn('github')` asks the site to
offer a sign-in service, which it does once that service's keys are on the server. Write schemas with the `z` the SDK exports, which is
the Zod it checks them with.

```ts
import { definePlugin, html, SDK_API_VERSION, z } from '@funa-cms/core-sdk'

export const pricing = definePlugin({
  slug: 'acme',
  name: 'Acme pricing',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup({ content }) {
    content.registerBlock({
      name: 'pricing', // its type is `acme:pricing`
      label: 'Pricing',
      attrs: z.strictObject({ plan: z.string().min(1).max(40), price: z.number().int().min(0) }),
      render: ({ plan, price }) => html`<p class="acme-plan">${plan} costs ${price}</p>`,
    })
    content.extendPostMeta('page', { acmeRating: z.number().int().min(1).max(5).optional() })
  },
})
```

**Blocks.** A block's type is the plugin's slug and its name, so one plugin can't take over
another's. `html` escapes every value put into it; `raw` trusts HTML the plugin wrote itself. A post
whose block has settings the schema refuses isn't saved, and says which block. On the site, the
block's HTML sits in a box of core's, `of-block of-block--acme--pricing`, with the design chosen in the
builder, so styles, entrance animations and hiding per device work as on any element. `render` runs
whenever a post is drawn, so it must not wait on anything; one that throws, or settings it refuses
after the plugin changes, draws nothing rather than breaking the page.

The admin half offers each block in the page builder's palette, under "From plugins", through the
`builder:blocks` slot, whose component is the block's settings panel:

```tsx
defineAdminPlugin({
  slug: 'acme',
  setup({ slots }) {
    slots.addFill('builder:blocks', {
      id: 'pricing',
      component: ({ attrs, setAttrs, editable }) => (/* inputs calling setAttrs({ plan }) */),
      meta: { type: 'acme:pricing', label: 'Pricing', hint: 'Plans and prices',
              create: () => ({ plan: 'Basic', price: 5 }) },
    })
  },
})
```

A block is offered only while the server draws that type too, and only for the plugin's own types.
The canvas shows the server's own drawing of it, for the device being previewed
(`POST /api/blocks/preview`), and says when its settings would keep it off the site. `GET /api/blocks`
lists the types the server draws.

**Switched off**, a plugin's blocks stay in posts exactly as they were, but the site leaves them out,
the builder says the plugin isn't active, and saving doesn't check them. A post's HTML is drawn when
it's saved, so when plugins are switched on or off, the scheduler draws the posts showing their blocks
again, a hundred a run (every minute on Bun, at each cron run on Workers), once the server it runs on
has the new set of plugins; the posts keep their versions and history. The text editor, which can't
hold blocks it has no node for, keeps each such block whole, as a box that can be moved or deleted,
and puts it back as it was when saved.

**Other places in the admin**, through `slots.addFill`: `editor:sidebar` (a panel beside a post, with
a `title`), `editor:toolbar` (beside the text editor's buttons), `dashboard:widgets` and
`settings:tabs` (with a `label`). A fill can be limited to a `capability`, or to some posts with
`when`, and one that throws is contained, so the rest of the admin works on. Editor fills get the post
as it stands, unsaved, as `document`: its `title`, `status`, `contentAst`, `meta` and whether the
person may change it (`canEdit`), and `setMeta(key, value)` to keep a field of the plugin's own, saved
with the post and checked against what the plugin registered. `seo` and `css` belong to core, and
`setMeta` refuses them.

## 📦 Moving a site

**Import and export**, in the admin, downloads the whole site as one JSON file, for super admins
(`site.export`): its settings (title, menus, reading, theme and look, comments, image sizes, form
notices and custom CSS), the people who wrote, commented or uploaded anything, categories, tags and
other terms, every post of every kind with drafts, terms, saved sections, headers, footers and
templates, the media library's details, comments other than spam, and old addresses that redirect.
It's written as it's read, so a large site doesn't need much memory. Passwords and sign-ins, what's
sent with forms, plugins' settings, revisions, and the addresses and browsers people commented from
stay behind.

On the new site, choose the file under **Import another site**. Everything keeps its id, so links,
saved sections and menus still point where they did, and running it again, with the same file or a
newer one, brings in only what's new; what's here already is left as it is. Files are downloaded from
the old site, within `MEDIA_MAX_UPLOAD_MB`, so keep it running until then, and every image and link to
a file then points at its copy here. People are matched by email address; anyone new gets an account
with no password, set in Users, and a super admin on the old site comes in as an editor. A header,
footer or template this site already has its own of stays. The site's address stays this site's, and
a home page that didn't come across is left unset. Code (custom CSS and HTML elements) needs a super
admin, as when it's typed in. Untick **Use its settings** to bring in the content alone.

## 🚚 Moving from another blog

Funa CMS reads WXR, the XML export most blogging platforms make. On the old site, export all its
content as a WXR file and download it. Then open **Import and export** in the admin (super admins
only), choose the file under Import a WXR export and press Import: it shows its progress, then a
report.
Or, from `apps/server`:

```sh
bun run import:wxr ~/Downloads/mysite.2026-11-10.xml
```

It imports into the database named by `DATABASE_URL` in `.env`, the same one the server uses, and needs
the site's first admin account to exist. It brings in:

- **People** who wrote posts. Someone whose email is already here keeps their account. Everyone else
  gets the `author` role, or the one given with `--role`, and no password: set one for each in Users
  before they can sign in. Exports don't say what role anyone had.
- **Categories, tags and other taxonomies**, with their nesting. A taxonomy this site doesn't have is
  set up when its first term arrives, unless its name is already a top-level address here.
- **Posts, pages and plugin post types** this site has set up, with their authors, dates, status,
  terms, excerpts and parent pages. Content is converted from both the block editor and the classic
  editor. Private and password-protected posts become drafts, since there's no equivalent here.
  Yoast and Rank Math search titles and descriptions come across too.
- **Comments**, with their threads, statuses and dates. Pingbacks and trackbacks are left out unless
  you add `--pingbacks`.
- **Menus**. Exports don't say where a theme showed each menu, so the main menu fills an empty
  `primary` location and a footer menu an empty `footer`. Other menus keep their own names.
- **Files**: the media library's images, video, audio and PDFs, with their alt text and captions,
  resized like any upload. Posts' images, links to files and featured images point at the library,
  whichever size of an image a post used, and `[gallery]` becomes its images. Files a post uses from
  the old site that the export doesn't list, as in an export of posts alone, are fetched as they're
  found. Images from other sites are left where they are.
- **The site's title, tagline and language**, if this site still has the defaults.

Each post is saved with its revision and terms as one write, as the file is read, so a large export
doesn't need much memory. Every item is remembered by its old id in `import_records`, so running
the import again, with the same file or a newer export from the same site, brings in only what's new.
Things already here are left as they are, including any edits made since. Something deleted since is
imported again, as importers usually do. If an import stops partway, running it again picks up
where it stopped.

The report lists what came in, what was left out and why, and a note for anything that couldn't come
across as it was, such as a shortcode kept as text. `--report report.json` saves every note. Plugins'
publishing hooks don't run during an import, since the posts were published long ago.

Files are downloaded from the old site, one at a time, within `MEDIA_MAX_UPLOAD_MB`, into the storage
the server uses (`MEDIA_STORAGE`). If the old site is offline or slow, copy its `wp-content/uploads`
folder and add `--uploads <folder>`: files are read from there, and only those it lacks are
downloaded. `--no-media` leaves files out. A file that couldn't be fetched is listed in the report and
tried again on the next run, and posts imported before their files came across are then pointed at
the library, as a new revision. Nothing else about those posts changes. The same file twice is stored
once. Downloads never reach private network addresses, other than the old site's own, so an export
can't be used to reach machines behind the server.

**Old addresses keep working.** Each post's, page's, term's, author's and file's address on the old
site redirects, with a 301, to where it is now: permalinks such as `/2025/03/15/a-post/`, the
`?p=21`, `?page_id=2`, `?cat=3`, `?tag=boats` and `?author=2` forms, `/category/travel/ferries/`,
`/tag/boats/`, `/author/jo/`, attachment pages, and files under `wp-content/uploads`, including
the old site's resized copies. Their feeds and later pages, such as `/category/travel/feed/` and
`/category/travel/page/2/`, lead to the same here. A redirect names what it leads to, so it still
lands after a slug is changed, and one whose page is gone or unpublished simply misses. Point the old
domain at this site, and visitors and search engines follow along. Redirects are only looked up for
addresses the website has nothing at, and for the old site's query addresses, so pages that exist never
wait on them. Term addresses assume the default `category` and `tag` bases.

**From the admin:** the export is uploaded, so it can be at most 64 MB, and only one import runs at a
time. Keep the page open until it finishes. On Bun or Docker an import of any size runs to the end. On
Cloudflare Workers it runs inside one request, so a large site can stop partway: run it again and it
carries on, or split the export on the old site (by date or author), or run the command line against a
Postgres or libSQL database.

## 🧮 Database drivers

| Driver           | Connect with               | Notes                                                                   |
| ---------------- | -------------------------- | ----------------------------------------------------------------------- |
| libSQL or SQLite | `file:` or `libsql:` URL   | Local writes are queued in-process, see `adapters/libsql-write-gate.ts` |
| PostgreSQL       | `postgres:` URL            | Adds a GIN index for querying `posts.meta`                              |
| Cloudflare D1    | `createD1Database(env.DB)` | No interactive transactions, so check `handle.interactiveTransactions`  |

The Postgres and D1 tests run offline against PGlite and Miniflare, so no Docker is needed.

## 🤝 Contributing

Bug reports, fixes, themes, plugins and documentation are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md)
and the [code of conduct](CODE_OF_CONDUCT.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

## 📜 Licence

Copyright (C) 2026 Siyamex and contributors.

Funa CMS is free software: you can redistribute it and/or modify it under the terms of the GNU
General Public License as published by the Free Software Foundation, either version 3 of the License,
or (at your option) any later version. It is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR
PURPOSE. See [LICENSE](LICENSE) for the full terms.
