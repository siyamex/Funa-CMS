import type { PresetShape, Words } from '@funa-cms/preset-kit/shape'

const words = (en: string, dv: string): Words => ({ en, dv })

const number = words('Reference number', 'ނަންބަރު')

/** An island, atoll or city council's site: notices, tenders and decisions, with their documents. */
export const council: PresetShape = {
  slug: 'council',
  name: 'Council site',
  version: '1.0.0',
  starterVersion: 1,
  tagline: words('Serving our community', 'މުޖުތަމަޢުގެ ޚިދުމަތުގައި'),
  types: [
    {
      slug: 'notice',
      singular: words('Notice', 'އިޢުލާނު'),
      plural: words('Notices', 'އިޢުލާނުތައް'),
      fields: [
        { key: 'noticeNumber', label: number, kind: 'text' },
        { key: 'closesOn', label: words('Closes on', 'ސުންގަޑި'), kind: 'date' },
      ],
      taxonomies: ['notice-type', 'island'],
    },
    {
      slug: 'tender',
      singular: words('Tender', 'ބީލަން'),
      plural: words('Tenders', 'ބީލަންތައް'),
      fields: [
        { key: 'tenderNumber', label: number, kind: 'text' },
        { key: 'deadline', label: words('Bids close', 'ސުންގަޑި'), kind: 'datetime' },
      ],
      taxonomies: ['tender-status'],
    },
    {
      slug: 'resolution',
      singular: words('Resolution', 'ގަރާރު'),
      plural: words('Resolutions', 'ގަރާރުތައް'),
      fields: [
        { key: 'resolutionNumber', label: number, kind: 'text' },
        { key: 'decidedOn', label: words('Decided on', 'ނިންމި ތާރީޚު'), kind: 'date' },
      ],
      taxonomies: [],
    },
  ],
  taxonomies: [
    {
      slug: 'notice-type',
      name: words('Notice type', 'އިޢުލާނުގެ ބާވަތް'),
      hierarchical: true,
      postTypes: ['notice'],
      terms: [
        { slug: 'general', name: words('General', 'އާންމު') },
        { slug: 'jobs', name: words('Jobs', 'ވަޒީފާ') },
        { slug: 'meetings', name: words('Meetings', 'ބައްދަލުވުން') },
      ],
    },
    {
      slug: 'tender-status',
      name: words('Tender status', 'ބީލަމުގެ ޙާލަތު'),
      hierarchical: true,
      postTypes: ['tender'],
      terms: [
        { slug: 'open', name: words('Open', 'ހުޅުވިފައި') },
        { slug: 'closed', name: words('Closed', 'ބަންދުވެފައި') },
      ],
    },
    {
      // Community updates are ordinary posts, grouped by the island or ward they're about.
      slug: 'island',
      name: words('Island or ward', 'ރަށް / އަވަށް'),
      hierarchical: true,
      postTypes: ['post', 'notice'],
      terms: [],
    },
  ],
  pages: [
    {
      slug: 'about',
      title: words('About the council', 'ކައުންސިލާބެހޭ'),
      body: [
        words('Tell people who the council is and what it does.', 'ކައުންސިލާބެހޭ މަޢުލޫމާތު މިތަނުގައި ލިޔުއްވާ.'),
      ],
    },
    {
      slug: 'services',
      title: words('Services', 'ޚިދުމަތްތައް'),
      body: [
        words('List the services people can ask for, and how.', 'ކައުންސިލުން ދެއްވާ ޚިދުމަތްތައް މިތަނުގައި ލިޔުއްވާ.'),
      ],
    },
    {
      slug: 'contact',
      title: words('Contact us', 'ގުޅުއްވުމަށް'),
      body: [
        words(
          'Add the office address, phone number and opening hours.',
          'އޮފީހުގެ އެޑްރެސް، ފޯން ނަންބަރު އަދި ގަޑިތައް ލިޔުއްވާ.',
        ),
      ],
    },
  ],
  menu: [
    { page: 'about' },
    { type: 'notice' },
    { type: 'tender' },
    { type: 'resolution' },
    { page: 'services' },
    { page: 'contact' },
  ],
}
