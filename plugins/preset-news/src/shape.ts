import type { PresetShape, Words } from '@funa-cms/preset-kit/shape'

const words = (en: string, dv: string): Words => ({ en, dv })

const desks = [
  { slug: 'local', name: words('Local', 'ރާއްޖެ') },
  { slug: 'politics', name: words('Politics', 'ސިޔާސީ') },
  { slug: 'business', name: words('Business', 'ވިޔަފާރި') },
  { slug: 'sports', name: words('Sports', 'ކުޅިވަރު') },
  { slug: 'world', name: words('World', 'ދުނިޔެ') },
]

/**
 * A newsroom's site. Articles are ordinary posts, so every theme, feed, comment and archive works on
 * them; the preset adds desks, the featured and breaking marks, and bylines.
 */
export const news: PresetShape = {
  slug: 'news',
  name: 'News site',
  version: '1.0.0',
  starterVersion: 1,
  tagline: words('News as it happens', 'އެންމެ ފަހުގެ ޚަބަރު'),
  types: [],
  taxonomies: [
    {
      slug: 'desk',
      name: words('Desk', 'ބައި'),
      hierarchical: true,
      postTypes: ['post'],
      terms: desks,
    },
    {
      slug: 'highlight',
      name: words('Highlight', 'ހައިލައިޓް'),
      hierarchical: true,
      postTypes: ['post'],
      terms: [
        { slug: 'breaking', name: words('Breaking', 'ހޫނު ޚަބަރު') },
        { slug: 'featured', name: words('Featured', 'ޚާއްޞަ') },
      ],
    },
  ],
  pages: [
    {
      slug: 'about',
      title: words('About us', 'އަޅުގަނޑުމެންނާބެހޭ'),
      body: [
        words(
          'Say who you are, who owns the newsroom and how you work.',
          'ނޫސް އިދާރާއާބެހޭ މަޢުލޫމާތު މިތަނުގައި ލިޔުއްވާ.',
        ),
      ],
    },
    {
      slug: 'contact',
      title: words('Contact us', 'ގުޅުއްވުމަށް'),
      body: [
        words(
          'Add how to send a tip, a correction or a complaint.',
          'ޚަބަރެއް، އިޞްލާޙެއް ނުވަތަ ޝަކުވާއެއް ފޮނުވާނެ ގޮތް ލިޔުއްވާ.',
        ),
      ],
    },
  ],
  menu: [
    ...desks.map((desk) => ({ taxonomy: 'desk', term: desk.slug })),
    { page: 'about' },
    { page: 'contact' },
  ],
  byline: { key: 'byline' },
  alerts: { taxonomy: 'highlight', term: 'breaking', withinHours: 48 },
}
