/**
 * Makes the project website in `website/` from the pages here and the guides, so the theme and plugin
 * guides are the repository's own and can't drift. Run `bun website-src/build.ts` and commit the result.
 * Icons are from Lucide (ISC licence).
 */
import icons from './icons.json'

const root = new URL('../', import.meta.url)
const read = async (path: string) =>
  (await Bun.file(new URL(path, root)).text()).replaceAll('\r\n', '\n')
const write = (path: string, text: string) => Bun.write(new URL(path, root), text)

const SITE = 'https://siyamex.github.io/Funa-CMS/'
const REPO = 'https://github.com/siyamex/Funa-CMS'

const icon = (name: string): string => {
  const body = (icons as Record<string, string>)[name]
  if (!body) throw new Error(`No icon called ${name}`)
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`
}

interface Page {
  /** Where it's written, under `website/`. */
  path: string
  title: string
  description: string
  nav: 'home' | 'features' | 'guide'
  main: string
}

const NAV = [
  { id: 'home', label: 'Home', href: 'index.html' },
  { id: 'features', label: 'Features', href: 'features.html' },
  { id: 'guide', label: 'Guides', href: 'guide/index.html' },
] as const

function layout({ path, title, description, nav, main }: Page): string {
  const base = path.includes('/') ? '../' : ''
  const links = NAV.map(
    (item) =>
      `<a href="${base}${item.href}"${item.id === nav ? ' aria-current="page"' : ''}>${item.label}</a>`,
  ).join('\n          ')
  const url = SITE + path.replace(/index\.html$/, '')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/png" href="${base}assets/mark.png" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${SITE}assets/dashboard-light.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="stylesheet" href="${base}style.css" />
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <header class="top">
      <div class="wrap top-row">
        <a class="brand" href="${base}index.html">
          <img src="${base}assets/mark.png" alt="" width="36" height="36" />
          <span>Funa <b>CMS</b></span>
        </a>
        <nav aria-label="Main">
          ${links}
          <a class="button small" href="${REPO}">GitHub</a>
        </nav>
      </div>
    </header>
    <main id="main">
${main}
    </main>
    <footer>
      <div class="wrap">
        <p>Funa CMS is free software under the GPL, version 3 or later.</p>
        <p>
          <a href="${base}guide/index.html">Guides</a>
          <a href="${REPO}/releases">Releases</a>
          <a href="${REPO}/issues">Report a problem</a>
          <a href="${REPO}/blob/main/CONTRIBUTING.md">Contribute</a>
        </p>
      </div>
    </footer>
  </body>
</html>
`
}

/** Fills in `{{icon:Name}}` in a page written by hand. */
const withIcons = (text: string) => text.replace(/\{\{icon:(\w+)\}\}/g, (_, name) => icon(name))

/** A picture of the idea, shown above a guide's text. */
const flow = (id: string, title: string, steps: readonly (readonly [string, string])[]) =>
  `<div class="diagram"><svg viewBox="0 0 920 130" role="img" aria-labelledby="${id}-title">
  <title id="${id}-title">${title}</title>
  <defs><marker id="${id}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="d-head" /></marker></defs>
  ${steps
    .map(
      ([name, about], index) =>
        `<g class="d-box"><rect x="${10 + index * 320}" y="25" width="260" height="80" rx="14" /></g><text x="${140 + index * 320}" y="61">${name}</text><g class="d-small"><text x="${140 + index * 320}" y="86">${about}</text></g>${index < steps.length - 1 ? `<g class="d-line" marker-end="url(#${id}-arrow)"><path d="M${270 + index * 320} 65H${326 + index * 320}" /></g>` : ''}`,
    )
    .join('')}
</svg></div>`

const GUIDES = [
  {
    slug: 'install',
    icon: 'Download',
    title: 'Install Funa CMS',
    short: 'Install',
    about: 'Docker, your own server or Cloudflare Workers, then the first steps.',
    source: 'website-src/content/install.md',
    diagram: flow(
      'install',
      'Choose Docker, source or Workers, start it, then create your account with the setup token.',
      [
        ['1. Choose', 'Docker, source or Workers'],
        ['2. Start it', 'the server and the website'],
        ['3. Set up', 'your account, with the token'],
      ],
    ),
  },
  {
    slug: 'sites',
    icon: 'Layers',
    title: 'Several sites',
    short: 'Several sites',
    about: 'A council, school or news site with one command, and how to run more than one.',
    source: 'docs/SITES.md',
    diagram: flow('sites', 'One copy of the code runs several sites, each with its own folder.', [
      ['One copy of the code', 'built once'],
      ['A folder each', 'settings, database, uploads'],
      ['A domain each', 'through your reverse proxy'],
    ]),
  },
  {
    slug: 'themes',
    icon: 'Palette',
    title: 'Build a theme',
    short: 'Themes',
    about: 'Templates in Astro, palettes, fonts and the theme editor.',
    source: 'docs/THEMES.md',
    diagram: flow(
      'theme',
      'The server prepares a page, your theme templates draw it, and the reader gets HTML.',
      [
        ['Page data', 'posts, menus, settings'],
        ['Your theme', 'Astro templates and styles'],
        ['HTML', 'what the reader sees'],
      ],
    ),
  },
  {
    slug: 'plugins',
    icon: 'Puzzle',
    title: 'Build a plugin',
    short: 'Plugins',
    about: 'Content types, hooks, admin panels, blocks, and packaging for upload.',
    source: 'website-src/content/plugins.md',
    diagram: flow(
      'plugin',
      'Write the server and admin halves, add the plugin to the site, then turn it on.',
      [
        ['Write it', 'server half and admin half'],
        ['Add it', 'list it in the site'],
        ['Turn it on', 'under Plugins'],
      ],
    ),
  },
] as const

/** A heading's address, made as GitHub makes it, so the guides' own links keep working. */
const anchor = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')

function guideHtml(markdown: string) {
  // The title is the page's own, and a hand-written contents list is replaced by the side one.
  const body = markdown
    .replace(/^# .*\n/, '')
    .replace(/^(?:- \[[^\]]+\]\(#[^)]+\)\n)+/m, '')
    // Links to files in the repository go to GitHub; the other guides are pages here.
    .replace(/\]\((?:docs\/)?THEMES\.md\)/g, '](themes.html)')
    .replace(/\]\((?:docs\/)?PLUGINS\.md\)/g, '](#packaging-a-plugin-for-upload)')
    .replace(
      /\]\((?!https?:|#|themes\.html|plugins\.html|install\.html|sites\.html)([^)]+)\)/g,
      `](${REPO}/blob/main/$1)`,
    )
  const contents: { id: string; text: string }[] = []
  const html = Bun.markdown
    .html(body)
    .replace(/<h([23])>(.*?)<\/h\1>/g, (_, level: string, inner: string) => {
      const id = anchor(plain(inner))
      if (level === '2') contents.push({ id, text: plain(inner) })
      return `<h${level} id="${id}">${inner}</h${level}>`
    })
    // Wide tables scroll inside their own box rather than the page.
    .replaceAll('<table>', '<div class="scroll"><table>')
    .replaceAll('</table>', '</table></div>')
  return { html, contents }
}

const guideTabs = (current: string) =>
  `<nav class="tabs" aria-label="Guides">${GUIDES.map(
    (guide) =>
      `<a href="${guide.slug}.html"${guide.slug === current ? ' aria-current="page"' : ''}>${icon(guide.icon)} ${guide.short}</a>`,
  ).join('')}</nav>`

for (const name of ['index', 'features'] as const) {
  const source = await read(`website-src/${name}.html`)
  const [, title = '', description = '', main = ''] =
    /^<!-- title: (.*?) -->\n<!-- description: (.*?) -->\n([\s\S]*)$/.exec(source) ?? []
  if (!main) throw new Error(`${name}.html needs a title and a description`)
  await write(
    `website/${name}.html`,
    layout({
      path: `${name}.html`,
      title,
      description,
      nav: name === 'index' ? 'home' : 'features',
      main: withIcons(main).trimEnd(),
    }),
  )
}

for (const guide of GUIDES) {
  const { html, contents } = guideHtml(await read(guide.source))
  const list = contents.map((each) => `<li><a href="#${each.id}">${each.text}</a></li>`).join('')
  await write(
    `website/guide/${guide.slug}.html`,
    layout({
      path: `guide/${guide.slug}.html`,
      title: `${guide.title} · Funa CMS`,
      description: guide.about,
      nav: 'guide',
      main: `<div class="wrap guide">
  ${guideTabs(guide.slug)}
  <h1>${guide.title}</h1>
  ${guide.diagram}
  <div class="guide-grid">
    <aside aria-label="On this page"><p>On this page</p><ol>${list}</ol></aside>
    <article class="prose">${html}</article>
  </div>
</div>`,
    }),
  )
}

await write(
  'website/guide/index.html',
  layout({
    path: 'guide/index.html',
    title: 'Guides · Funa CMS',
    description: 'How to install Funa CMS, and how to build themes and plugins for it.',
    nav: 'guide',
    main: `<section><div class="wrap">
  <h1 class="center">Guides</h1>
  <p class="intro">Start by installing. Then make the site look and behave the way you need.</p>
  <div class="grid three">${GUIDES.map(
    (guide) =>
      `<a class="card link" href="${guide.slug}.html"><span class="badge">${icon(guide.icon)}</span><h2>${guide.title}</h2><p>${guide.about}</p></a>`,
  ).join('')}</div>
  <p class="note">More in the repository: <a href="${REPO}/blob/main/docs/EDITOR.md">the visual editor</a>, <a href="${REPO}/blob/main/docs/SOCIAL-SIGN-IN.md">social sign-in</a> and <a href="${REPO}/blob/main/DEPLOYING.md">deploying</a>.</p>
</div></section>`,
  }),
)

console.log('Website written to website/')
