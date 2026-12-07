# 🎨 Building a theme for Funa CMS

A theme decides how the public website looks: its header and footer, how lists of posts are laid out,
and how one post or page reads. This guide takes you from nothing to a theme people can choose under
**Theme** in the admin, with its own colour palettes and fonts, and with every choice in the theme
editor working in it.

You'll need the repository running locally (see the README's Getting started) and some knowledge of
HTML, CSS and [Astro](https://astro.build) components. No knowledge of the server is needed: a theme
only receives data and turns it into HTML.

- [How a theme works](#how-a-theme-works)
- [Start from a copy](#1-start-from-a-copy)
- [Describe the theme](#2-describe-the-theme)
- [The layout every page shares](#3-the-layout-every-page-shares)
- [Templates](#4-templates)
- [Palettes and fonts](#5-palettes-and-fonts)
- [Honour the Theme page's layout choices](#6-honour-the-theme-pages-layout-choices)
- [Sections and the theme editor](#7-sections-and-the-theme-editor)
- [Check it](#8-check-it)
- [Checklist](#checklist)

## How a theme works

For every address, the website asks the API for the page's data (`GET /api/site/page?path=…`) and
gets back a `ThemePage`: the site's title and language, its menus, the look chosen for the theme,
and a `route` saying what's at the address, such as one post, a list of posts or nothing at all. The
theme picks a template for the route and renders it. Everything in `ThemePage` is typed in
`@funa-cms/core-sdk`, and the server is checked against those types when it's compiled, so a theme
written against them can't drift from the API.

A theme is an npm package in `themes/`, whose default export is `defineTheme(...)`, with Astro
components as its templates. Components every theme needs (head tags, menus, pictures, paging,
comments, search) come ready-made in the theme kit, `@funa-cms/theme-kit`, so a theme only lays out
its own pages.

The themes that come with Funa CMS are complete examples, from plain to elaborate:

| Theme            | Worth reading for                                                     |
| ---------------- | --------------------------------------------------------------------- |
| `themes/default` | The smallest complete theme: one column, right-to-left ready          |
| `themes/harbor`  | Cards, a sticky header with dropdown menus, a dark footer             |
| `themes/folio`   | Image tiles and large pictures                                        |
| `themes/gazette` | A masthead and a lead story above a grid                              |
| `themes/dhivehi` | A right-to-left news theme in Thaana, with its own font               |
| `themes/store`   | A banner, picture-first product cards and a two-column product page   |
| `themes/agency`  | A bold statement, numbered work tiles, case studies, a contact footer |

## 1. Start from a copy

The quickest start is to copy the theme closest to what you want. Here, a theme called **Atelier**,
started from Store:

```sh
cp -r themes/store themes/atelier
rm -rf themes/atelier/node_modules
```

In `themes/atelier/package.json`, change the name to `@funa-cms/theme-atelier`. Then find and replace
Store's class prefix, `st-`, with one of your own, such as `at-`, in every file under `src/`: each
theme keeps its classes to a prefix of its own, so they can never clash with the kit's or the layout
blocks' (`of-…`).

Install it in the website: add `"@funa-cms/theme-atelier": "workspace:*"` to the dependencies in
`apps/site/package.json`, and add it to the list in `apps/site/src/themes.ts`:

```ts
import atelier from '@funa-cms/theme-atelier'

export const themes = [defaultTheme, harbor, folio, gazette, dhivehi, store, agency, atelier]
```

Run `bun install` from the repository's root, so the new package is linked.

## 2. Describe the theme

`src/index.ts` names the theme and lists its templates:

```ts
import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

export default defineTheme<AstroComponentFactory>({
  slug: 'atelier', // lower-case letters, digits and hyphens; what the site's setting stores
  name: 'Atelier', // what the admin shows
  version: '1.0.0', // semantic version
  description: 'For a small studio: …', // shown on the theme's card in the admin
  category: 'portfolio', // blog, news, shop, portfolio, business, agency or other
  menus: { primary: 'Main menu', footer: 'Footer' }, // menu locations, with labels for the admin
  style, // palettes and fonts, below
  templates: { index: Index, singular: Single, archive: Archive, '404': NotFound },
})
```

`category` puts the theme under one of the admin's filters, with its icon, so people find it by
what their site is for. Left out, it's listed under Other.

`defineTheme` checks all of this when the website starts, so a mistake, such as a palette colour that
isn't `#rrggbb`, stops the site with a message naming it rather than breaking some page later.

## 3. The layout every page shares

Most themes have one `Layout.astro` that every template wraps its content in. Whatever it looks like,
it must include these pieces from the kit, in these places, for the site's features to work:

```astro
---
import type { ThemePage } from '@funa-cms/core-sdk'
import BlockScripts from '@funa-cms/theme-kit/BlockScripts.astro'
import CustomCss from '@funa-cms/theme-kit/CustomCss.astro'
import HeadTags from '@funa-cms/theme-kit/HeadTags.astro'
import Menu from '@funa-cms/theme-kit/Menu.astro'
import PreviewBar from '@funa-cms/theme-kit/PreviewBar.astro'
import SitePart from '@funa-cms/theme-kit/SitePart.astro'
import ThemeStyle from '@funa-cms/theme-kit/ThemeStyle.astro'
import '@funa-cms/core-sdk/blocks.css' // the layout blocks' styles
import '@funa-cms/theme-kit/kit.css' // comments, search, paging and notices
import '../styles.css' // the theme's own, last
import { style } from '../style'

const { page, wide = false } = Astro.props
const built = page.parts.main
---

<html lang={page.site.locale} dir={page.site.direction}>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <HeadTags tags={page.head} fallbackTitle={page.site.title} />
    <ThemeStyle style={style} page={page} />
  </head>
  <body class="my-theme">
    <CustomCss page={page} />
    <PreviewBar page={page} />
    {page.parts.header ? <SitePart part="header" html={page.parts.header} /> : <header>…</header>}
    <main id="content" tabindex="-1">
      {built !== null ? <Fragment set:html={built} /> : <slot />}
    </main>
    {page.parts.footer ? <SitePart part="footer" html={page.parts.footer} /> : <footer>…</footer>}
    <BlockScripts />
  </body>
</html>
```

| Piece             | Why it's needed                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `HeadTags`        | The title, description, social cards, feed links and structured data the server worked out |
| `ThemeStyle`      | The palette, fonts and layout choices made on the Theme page, as CSS variables             |
| `CustomCss`       | The site's and the page's own CSS. First in `<body>`, so it comes after the theme's styles |
| `PreviewBar`      | Says a page is a private preview, of a draft or of a look not saved yet                    |
| `SitePart`        | A header or footer the site built in the page builder, shown in place of the theme's own   |
| `page.parts.main` | A list page the site built in the page builder, shown in place of the theme's own list     |
| `BlockScripts`    | Makes tabs, accordions, sliders and the gallery lightbox work                              |

Give the theme's own header a link home with `rel="home"`, use `Menu` for each menu location, and a
skip link to `#content` for keyboard users, as the included themes do.

### Keep your styles to your own pages

The website serves every installed theme's styles in one file, so a rule like `body { … }`, `a { … }` or
`:root { --of-radius: … }` in one theme would reach the pages of every other. Give the `<body>` a class
of your theme's own, and scope page-wide rules to it, keeping their weight as it was so your components
and the Theme page's choices still win:

```css
:where(:root:has(> body.my-theme)) {
  --mt-accent: var(--of-color-accent);
  --of-radius: 0.75rem;
}
/* The kit's settings, such as the header's height, a little stronger than the kit's defaults. */
:root:has(> body.my-theme) {
  --fk-header-height: 4.5rem;
}
body:where(.my-theme) {
  font-family: var(--theme-font-body);
}
:where(.my-theme) a {
  color: var(--mt-accent);
}
:where(.my-theme) :is(h1, h2, h3) {
  line-height: 1.15;
}
```

Classes of your own, prefixed as the included themes do (`hb-`, `gz-`), need nothing more.

## 4. Templates

Each template is an Astro component given `{ page, route }`, typed as `TemplateProps`. Only `index`
is required; for each address the most specific template the theme has is used:

| Route            | Templates tried, in order                                                           |
| ---------------- | ----------------------------------------------------------------------------------- |
| Home             | `home`, `index`                                                                     |
| Post             | `single-{type}-{slug}`, `single-{type}`, `single`, `singular`, `index`              |
| Page             | `page-{slug}`, `page`, `singular`, `index`                                          |
| Category or tag  | `category-{slug}` or `tag-{slug}`, `category` or `tag`, `archive`, `index`          |
| Other taxonomies | `taxonomy-{taxonomy}-{term}`, `taxonomy-{taxonomy}`, `taxonomy`, `archive`, `index` |
| Author           | `author`, `archive`, `index`                                                        |
| Post type        | `archive-{type}`, `archive`, `index`                                                |
| Search           | `search`, `archive`, `index`                                                        |
| Not found        | `404`, `index`                                                                      |

`route.kind` says what the page is: `home`, `term`, `author`, `archive` and `search` carry a
`listing` of posts (`items`, `page`, `totalPages`, `totalItems`); `post` carries one `post` and its
`comments`; `notFound` carries nothing. A few rules keep every theme working with the rest of Funa
CMS:

- **Posts laid out in sections.** When `post.designed` is true, the post was built in the page builder:
  show `post.contentHtml` at the page's whole width, without the narrow reading column, and keep the
  title for screen readers only. When `post.templated` is also true, the site's own post template drew
  it, title and all, so show nothing else of the post.
- **HTML from the server** (`contentHtml`, `parts.*`) has been sanitised already: insert it with
  `set:html`. Everything else is text: let Astro escape it.
- **Pictures**: use `Picture` from the kit with a `sizes` that matches your layout, and `eager` only
  for the first picture on the page.
- **Comments**: `Comments` from the kit is the whole comments area, form included.
- **Paging and search**: `Pagination` and `SearchForm` from the kit.
- **Languages and direction**: write CSS with logical properties (`margin-inline-start`, not
  `margin-left`), and right-to-left sites need nothing more. `pageLanguage(page)` gives a post's own
  language where it differs from the site's.

The SDK also has `formatDate` (in the site's language and time zone), `pagination` and
`imageSources` for templates that need more control.

### What else a page carries

Beyond the route, every `page` has what a richer theme shows around it:

| Field                             | What it is                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `site.logo`                       | The logo chosen under Theme › Site, with `showTitle` if the name goes beside it, or null |
| `site.social`                     | The site's profiles elsewhere: `network`, `name` and `url`, in the order they were set   |
| `page.recent`                     | The four latest posts, never the one being shown                                         |
| `page.topics`                     | The busiest categories, each with its `count` of published posts                         |
| Each list item's `category`       | Its main category, `{ name, path }`, or null                                             |
| Each list item's `readingMinutes` | How long it takes to read                                                                |
| A post route's `related`          | Up to three posts sharing a category or tag. Empty for pages                             |
| A post route's `previous`, `next` | The posts of its type published just before and after. Null for pages                    |

### Ready-made pieces

The kit has the pieces the included themes are built from. Each takes its colours from the site's
palette, so it suits any theme; restyle it with your own rules, or with the `--fk-*` properties at the
top of `parts.css` (`--fk-brand-height`, `--fk-mark-size`, `--fk-cover-radius`, `--fk-header-height`).

| Piece             | What it does                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `Brand`           | The logo linking home, or a mark from the site's initials with its name                              |
| `NavMenu`         | A header menu whose nested links open as dropdowns, on hover, focus or the arrow button              |
| `MobileMenu`      | The menu button for phones, with every link, a search box and the social links. Works without script |
| `SocialLinks`     | `site.social` as each network's mark, named for screen readers                                       |
| `Cover`           | A post's picture, or artwork from the accent colour for one without, different for every post        |
| `PostMeta`        | Category, author, date and reading time on one line, in the order asked for                          |
| `PostCard`        | A post in a list: `stack`, `row`, `compact` or `overlay`                                             |
| `ShareLinks`      | Plain share links to X, Facebook, LinkedIn, WhatsApp and email, and "Copy link"                      |
| `AuthorBox`       | Who wrote the post, with a link to the rest of their posts                                           |
| `PostNav`         | The previous and next posts, with small covers                                                       |
| `RelatedPosts`    | "Keep reading": related posts, or the latest when none are related                                   |
| `FooterLists`     | Footer columns: the latest posts and the topics                                                      |
| `ReadingProgress` | A bar that fills as a post is read. Mark the post's element with `data-fk-article`                   |
| `BackToTop`       | A button back to the top, shown once the page has scrolled                                           |
| `ThemeScripts`    | What makes the dropdowns, phone menu, "Copy link", reading bar, back-to-top and sticky header work   |

Mark a header with `data-fk-header` to keep it at the top as the page scrolls, with a shadow once it
has. Put `ThemeScripts` once in the layout, beside `BlockScripts`. Everything still works without
it, more plainly.

### In another language

The pieces speak English unless a theme asks otherwise. Pass `lang` to any piece that has words, such
as `MobileMenu`, `NavMenu`, `Pagination`, `SearchForm`, `PostCard`, `PostMeta`, `ShareLinks`,
`AuthorBox`, `PostNav`, `RelatedPosts`, `FooterLists`, `BackToTop`, `PreviewBar` and the comments'
`Comments`, and it speaks that language: its labels, its reading time, its dates and the messages the
comment form and "Copy link" show in the browser. The kit speaks English and Dhivehi (`dv`); a code
it doesn't have falls back to English.

```astro
---
import { dateFor, wordsFor } from '@funa-cms/theme-kit/words.ts'
const kit = wordsFor('dv') // kit.search is 'ހޯދާ'
---
<Pagination listing={listing} lang="dv" />
<time datetime={iso}>{dateFor(iso, site, 'dv', { weekday: true })}</time>
```

`dateFor` writes a date as the language does, in the site's time zone, including Dhivehi, which
browsers have no date format for. To add a language, add its words to `themes/kit/src/words.ts`
(every word English has; the site's tests check that none is missing) and, if browsers can't write
its dates, its month names to `dateFor`.

The Dhivehi News theme shows the rest: it sets `<html lang="dv" dir="rtl">` whatever the site's
language setting, since everything it says is Dhivehi, and a post marked with a language of its own
keeps it on its `<article>`. It brings its own font, imported in its layout from an npm package
(`@fontsource-variable/noto-sans-thaana`), so the site serves the files itself; name it first in the
theme's font pairings. Thaana needs taller lines than Latin, no capitals and no letter spacing.

## 5. Palettes and fonts

`src/style.ts` lists what the site can choose on the Theme page. The first palette and the first font
pairing are where the theme starts.

```ts
import type { ThemeStyle } from '@funa-cms/core-sdk'

export const style: ThemeStyle = {
  palettes: [
    {
      id: 'linen', // lower-case; stored in the site's setting
      label: 'Linen', // shown in the admin
      colors: {
        background: '#fbf8f3', // the page
        text: '#1c1917', // writing on the background
        muted: '#6f665d', // quieter writing: dates, captions
        surface: '#f1ebe1', // panels, cards and bands
        border: '#e3d9cb', // lines between things
        accent: '#b4441f', // buttons, links and highlights
        onAccent: '#ffffff', // writing on the accent
        contrast: '#1c1917', // a strong band, such as a footer
        onContrast: '#fbf8f3', // writing on it
      },
      dark: { … }, // the same nine, for visitors whose device prefers dark. Optional
    },
  ],
  fonts: [
    { id: 'modern', label: 'Modern', heading: '"Avenir Next", Avenir, …, sans-serif', body: 'system-ui, …' },
  ],
}
```

- Every colour is `#rrggbb`. Check that `text` on `background`, `onAccent` on `accent` and
  `onContrast` on `contrast` are readable: a contrast of at least 4.5 to 1.
- Give palettes a `dark` version where you can. The Theme page's **Light or dark** choice uses it for
  **Always dark**, and says so when a palette has none.
- Fonts are stacks of names already on visitors' devices, ending in a generic family (`serif`,
  `sans-serif`, `monospace`), so pages load nothing from font services. Only letters, digits, spaces,
  quotes, commas, dots and hyphens are allowed.
- Offer three or four palettes and two or three pairings: enough to choose from, few enough to
  compare.

`ThemeStyle` writes the choice as variables on `:root`. Read them in your CSS, each with a fallback:

| Variable                                          | What it is                         |
| ------------------------------------------------- | ---------------------------------- |
| `--of-color-background`, `--of-color-surface`     | The page and panels                |
| `--of-color-accent`, `--of-color-on-accent`       | The accent and writing on it       |
| `--of-color-contrast`, `--of-color-on-contrast`   | A strong band and writing on it    |
| `--theme-text`, `--theme-muted`, `--theme-border` | Writing, quieter writing and lines |
| `--theme-font-heading`, `--theme-font-body`       | The chosen fonts                   |

```css
:root {
  --at-text: var(--theme-text, #1c1917);
  --at-accent: var(--of-color-accent, #b4441f);
}
```

## 6. Honour the Theme page's layout choices

Besides palettes and fonts, the Theme page offers choices that apply to any theme: **text size**,
**page width**, **spacing**, **corners** and **button shape**, and **light or dark**. They arrive as
shared variables. Each is unset until the site chooses something, so your theme's own look holds
until then. A theme supports them by building its sizes from these variables:

| Variable                                                | Chosen with   | How to use it                                                                 |
| ------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------- |
| `--of-font-scale`                                       | Text size     | Nothing to do: `blocks.css` scales the root font size. Size things in `rem`   |
| `--of-width-scale`                                      | Page width    | Multiply your container widths: `calc(72rem * var(--of-width-scale, 1))`      |
| `--of-space-scale`                                      | Spacing       | Multiply gutters and section padding: `calc(2rem * var(--of-space-scale, 1))` |
| `--of-radius`, `--of-radius-small`, `--of-radius-large` | Corners       | Use them for every `border-radius`; set your defaults on `:root`              |
| `--of-button-radius`                                    | Buttons       | Use it for buttons and button-like links; set your default on `:root`         |
| `color-scheme`                                          | Light or dark | Set `color-scheme: light dark` on `:root`, and the choice overrides it        |

Store's `:root` shows all of them together:

```css
:root {
  color-scheme: light dark;
  --st-container: calc(76rem * var(--of-width-scale, 1));
  --st-gutter: calc(clamp(1rem, 4vw, 2.5rem) * var(--of-space-scale, 1));
  --of-radius: 0.75rem; /* Store's own corners, until the site picks others */
  --of-radius-large: 1.25rem;
  --of-button-radius: 999px;
  --of-content-width: calc(76rem * var(--of-width-scale, 1));
  --of-wide-width: calc(92rem * var(--of-width-scale, 1));
  --of-gutter: var(--st-gutter);
}
```

Also set `--of-content-width`, `--of-wide-width` and `--of-gutter` to match your layout, so sections
built in the page builder line up with the theme's own content. `blocks.css` lists every other token
a theme may tune (`--of-space-*`, `--of-text-*`, `--of-shadow-*`, `--of-measure-*`).

## 7. Sections and the theme editor

The theme editor's **Sections** tab shows the page as a list: the header, the home page's sections,
the footer and post pages. People drag the home page's sections into order, hide them, add new ones
and fill them in, and switch parts of the header, footer and posts on or off. They can also click a
part of the preview to edit it. A theme takes part in three ways.

### Say which sections it draws

There are six kinds of home page section, the same in every theme. Each theme draws them in its own
style:

| Kind       | What it is                                                   | Settings                                      |
| ---------- | ------------------------------------------------------------ | --------------------------------------------- |
| `intro`    | A welcome banner: a big heading, a line of text and a button | `heading`, `text`, `buttonLabel`, `buttonUrl` |
| `featured` | The newest post shown large, with up to four beside it       | `title`, `count` (0 to 4)                     |
| `latest`   | Every post, newest first, with the page numbers              | `title`                                       |
| `topics`   | The categories with the most posts                           | `title`                                       |
| `cta`      | A heading, a line of text and a button, on a band of colour  | `heading`, `text`, `buttonLabel`, `buttonUrl` |
| `text`     | A heading and paragraphs of the site's own                   | `heading`, `text`                             |

List the kinds your theme draws, and how it arranges them until the site changes anything, in
`src/sections.ts`. Then add `sections` to `defineTheme`:

```ts
import type { ThemeSections } from '@funa-cms/core-sdk'
import { sectionOf } from '@funa-cms/shared'

export const sections: ThemeSections = {
  supports: ['intro', 'featured', 'latest', 'topics', 'cta', 'text'],
  defaults: [
    sectionOf('intro'),
    sectionOf('featured', 'featured', { title: 'Latest news', count: 3 }),
    sectionOf('latest'),
  ],
}
```

`latest` must be supported. It carries the page numbers, so it is always drawn, even if a site's
arrangement lost it. `defineTheme` refuses defaults of a kind the theme doesn't support. A theme
without `sections` lays out its home page itself, and the editor says so.

### Draw the home page from them

On the first page of the home page, draw the sections in order. `homeSections` gives the site's
arrangement, or your defaults, without hidden sections or kinds you don't support. `frontPosts`
splits the posts for a `featured` section into a lead, those beside it, and the rest for `latest`:

```astro
---
import { frontPosts, homeSections } from '@funa-cms/theme-kit/helpers.ts'
import HomeSection from '../components/HomeSection.astro'
import { sections } from '../sections'

const front = route.kind === 'home' && listing.page === 1
const drawn = front ? homeSections(page.theme.layout, sections) : []
const posts = frontPosts(listing.items, drawn, front)
---

{front && (
  <>
    <h1 class="visually-hidden">{page.site.title}</h1>
    {drawn.map((section) => <HomeSection section={section} page={page} listing={listing} posts={posts} />)}
  </>
)}
```

In `HomeSection.astro`, switch on `section.type` and read `section.settings`. Everything in the
settings is plain text. Let Astro escape it, never use `set:html` on it, and split a `text`
section's paragraphs with `paragraphsOf`. Empty settings mean "the theme's own". For example, an
empty `intro` heading should fall back to the site's tagline, and a `cta` without a link should go
to the Contact page if the menus have one. Other pages of the list, and category, tag, author and
search lists, keep their usual heading and grid.

### Honour the switches

`page.theme.layout` also carries what the header, footer and post pages show. Every switch is on
until the site turns it off. Leave a part out when its switch is off:

| `page.theme.layout.` | Switches                                                 |
| -------------------- | -------------------------------------------------------- |
| `header`             | `sticky`, `search`, `tagline`, `button` (a contact link) |
| `footer`             | `about`, `recent`, `topics`, `menu`, `invite`            |
| `post`               | `readingBar`, `share`, `authorBox`, `postNav`, `related` |

```astro
<header class="at-header" data-fk-header={header.sticky ? '' : undefined} {...editable('header', 'header')}>
  …
  <MobileMenu items={primary} site={site} search={header.search} />
</header>
```

A switch your theme has nothing for, such as a footer invitation it doesn't draw, needs nothing.

### Mark what can be clicked

The editor finds the parts of the preview by two attributes, which `editable(id, label)` from the
kit's helpers writes. Put them on each home page section (the section's `id` and its `type`), on the
theme's header (`'header'`), footer (`'footer'`) and a post's main column (`'post'`). The kit's
`SitePart` already marks a header or footer the site built itself, and a click on it opens the
builder. The attributes do nothing on the live site. In the editor's preview, the marked parts show
an outline and their name under the pointer, and a click selects them.

## 8. Check it

1. **Typecheck**, which reads the `.astro` files too:
   `bun run --filter @funa-cms/site typecheck`.
2. **See it.** Run the API and `bun run --filter @funa-cms/site dev`, open the admin's **Theme**
   page and press **Preview** on your theme's card: the editor shows the real site in it, beside its
   choices, before anything is saved. Drag, hide and add sections, click each part of the preview,
   and turn each switch off. Try each palette, both light and dark, every layout choice, a phone-sized
   preview, and a right-to-left language under Settings, General.
3. **Test it.** The website's tests in `apps/site/test/site.test.ts` render every theme through the
   same cases (the home page, a post, a built header and footer, search, a page that isn't there and
   more) from three tables. Add your theme to each: `THEMES` (with a palette and the accent it
   should produce), the list of slugs that builds `templatePages`, and `OWN_PARTS` (the classes on
   your own header and footer). If it draws sections, add it to `RICH_THEMES` too. Its home page
   is then also tested as arranged in the editor: sections reordered and hidden, and switches off.
   Then run `bun run --filter @funa-cms/site test`.
4. **Build** the website, `bun run --filter @funa-cms/site build`, and restart it.

## Checklist

- [ ] `defineTheme` with a unique slug, a name, a semantic version, a one-line description and a
  category
- [ ] A layout with `HeadTags`, `ThemeStyle`, `CustomCss`, `PreviewBar`, `SitePart` for the header and
  footer, `page.parts.main` in `<main>`, and `BlockScripts`
- [ ] An `index` template that handles every `route.kind`, including `notFound`
- [ ] Designed and templated posts shown at the page's whole width, without extras
- [ ] Classes under a prefix of the theme's own
- [ ] Three or more palettes, readable in light and dark, and two or more font pairings
- [ ] Widths, spacing, corners and buttons built from the shared variables
- [ ] `sections` declared, the home page drawn from them, the header, footer and post switches
  honoured, and the parts marked with `editable`
- [ ] Logical CSS properties throughout, and a skip link
- [ ] Added to `apps/site/package.json`, `apps/site/src/themes.ts` and the site's test tables
- [ ] Typecheck, tests and a look at every choice on the Theme page
