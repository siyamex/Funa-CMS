import type { PresetShape, Words } from '@funa-cms/preset-kit/shape'

const words = (en: string, dv: string): Words => ({ en, dv })

/** A school's site: circulars, the term calendar, admissions, staff and photo galleries. */
export const school: PresetShape = {
  slug: 'school',
  name: 'School site',
  version: '1.0.0',
  starterVersion: 1,
  tagline: words('Learning together', 'އެކުގައި އުނގެނުން'),
  types: [
    {
      slug: 'circular',
      singular: words('Circular', 'ސާކިއުލަރ'),
      plural: words('Circulars', 'ސާކިއުލަރތައް'),
      fields: [{ key: 'circularNumber', label: words('Number', 'ނަންބަރު'), kind: 'text' }],
      taxonomies: ['audience'],
    },
    {
      slug: 'event',
      singular: words('Event', 'ހަރަކާތް'),
      plural: words('Calendar', 'ކަލަންޑަރު'),
      fields: [
        { key: 'startsAt', label: words('Starts', 'ފަށާ'), kind: 'datetime' },
        { key: 'endsAt', label: words('Ends', 'ނިމޭ'), kind: 'datetime' },
        { key: 'venue', label: words('Venue', 'ތަން'), kind: 'text' },
      ],
      taxonomies: ['school-term', 'audience'],
      order: { by: 'upcoming', key: 'startsAt', until: 'endsAt' },
      listDate: 'startsAt',
    },
    {
      slug: 'admission',
      singular: words('Admission notice', 'ދާޚިލުވުމުގެ އިޢުލާނު'),
      plural: words('Admissions', 'ދާޚިލުވުން'),
      fields: [
        { key: 'opensOn', label: words('Applications open', 'ފޯމު ބަލައިގަތުން ފަށާ'), kind: 'date' },
        { key: 'closesOn', label: words('Applications close', 'ސުންގަޑި'), kind: 'date' },
      ],
      taxonomies: [],
    },
    {
      slug: 'staff',
      singular: words('Staff member', 'މުވައްޒަފު'),
      plural: words('Staff', 'މުވައްޒަފުން'),
      fields: [
        { key: 'position', label: words('Position', 'މަޤާމު'), kind: 'text' },
        { key: 'email', label: words('Email', 'އީމެއިލް'), kind: 'email' },
        { key: 'phone', label: words('Phone', 'ފޯން'), kind: 'phone' },
      ],
      taxonomies: ['department'],
      documents: false,
      order: { by: 'title' },
    },
    {
      slug: 'album',
      singular: words('Album', 'އަލްބަމް'),
      plural: words('Gallery', 'ފޮޓޯ ގެލެރީ'),
      fields: [{ key: 'takenOn', label: words('Date', 'ތާރީޚު'), kind: 'date' }],
      taxonomies: [],
      documents: false,
      photos: true,
      listDate: 'takenOn',
    },
  ],
  taxonomies: [
    {
      slug: 'audience',
      name: words('For', 'އަމާޒު'),
      hierarchical: true,
      postTypes: ['circular', 'event'],
      terms: [
        { slug: 'students', name: words('Students', 'ދަރިވަރުން') },
        { slug: 'parents', name: words('Parents', 'ބެލެނިވެރިން') },
        { slug: 'teachers', name: words('Teachers', 'މުދައްރިސުން') },
      ],
    },
    {
      slug: 'school-term',
      name: words('School term', 'ސްކޫލް ޓާމް'),
      hierarchical: true,
      postTypes: ['event'],
      terms: [
        { slug: 'term-1', name: words('Term 1', 'ފުރަތަމަ ޓާމް') },
        { slug: 'term-2', name: words('Term 2', 'ދެވަނަ ޓާމް') },
      ],
    },
    {
      slug: 'department',
      name: words('Department', 'ޑިޕާޓްމަންޓް'),
      hierarchical: true,
      postTypes: ['staff'],
      terms: [
        { slug: 'leadership', name: words('Leadership', 'އިސްވެރިން') },
        { slug: 'teaching', name: words('Teaching staff', 'ޓީޗިންގ ސްޓާފް') },
        { slug: 'administration', name: words('Administration', 'އިދާރީ މުވައްޒަފުން') },
      ],
    },
  ],
  pages: [
    {
      slug: 'about',
      title: words('About the school', 'ސްކޫލާބެހޭ'),
      body: [
        words(
          'Tell families about the school, its history and what it values.',
          'ސްކޫލާބެހޭ މަޢުލޫމާތު މިތަނުގައި ލިޔުއްވާ.',
        ),
      ],
    },
    {
      slug: 'contact',
      title: words('Contact us', 'ގުޅުއްވުމަށް'),
      body: [
        words(
          'Add the school address, phone number and office hours.',
          'ސްކޫލުގެ އެޑްރެސް، ފޯން ނަންބަރު އަދި އޮފީސް ގަޑިތައް ލިޔުއްވާ.',
        ),
      ],
    },
  ],
  menu: [
    { page: 'about' },
    { type: 'circular' },
    { type: 'event' },
    { type: 'admission' },
    { type: 'staff' },
    { type: 'album' },
    { page: 'contact' },
  ],
}
