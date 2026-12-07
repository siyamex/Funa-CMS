import {
  alignments,
  buttonSizes,
  buttonStyles,
  columnGaps,
  iconNames,
  iconSizes,
  MAX_COLUMN_WIDTH,
  MAX_GALLERY_COLUMNS,
  MAX_MAP_ZOOM,
  MAX_OVERLAY,
  MAX_RATING,
  MIN_COLUMN_WIDTH,
  MIN_GALLERY_COLUMNS,
  MIN_MAP_ZOOM,
  noticeTones,
  sectionHeights,
  sectionWidths,
  sliderAspects,
  socialShapes,
  spacerSizes,
  spacings,
  stackPoints,
} from '@funa-cms/shared'

/**
 * What each kind of element offers on the Content tab: its own settings, as the page keeps them. Each
 * field names the setting it changes and what it may be, so the panel can draw it and the page's own
 * rules (the same lists the renderer uses) decide what's allowed.
 */
export type Field =
  | { kind: 'text'; key: string; label: string; max?: number; placeholder?: string; hint?: string }
  | { kind: 'textarea'; key: string; label: string; max?: number; hint?: string }
  | { kind: 'url'; key: string; label: string; placeholder?: string; hint?: string }
  | {
      kind: 'select'
      key: string
      label: string
      options: readonly (readonly [string, string])[]
      empty?: string
    }
  | {
      kind: 'number'
      key: string
      label: string
      min: number
      max: number
      step?: number
      hint?: string
    }
  | { kind: 'toggle'; key: string; label: string; hint?: string }
  | { kind: 'moment'; key: string; label: string; hint?: string }
  | { kind: 'color'; key: string; label: string }
  | { kind: 'image'; label: string; src: string; mediaId: string }
  | { kind: 'place'; label: string }
  | { kind: 'video'; label: string }
  | { kind: 'code'; key: string; label: string; max: number; hint?: string }

const words = (
  list: readonly string[],
  names: Record<string, string> = {},
): (readonly [string, string])[] =>
  list.map(
    (value) =>
      [
        value,
        names[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replace(/-/g, ' '),
      ] as const,
  )

const SIDES = { start: 'At the start', center: 'In the middle', end: 'At the end' }
const SPACE = {
  none: 'None',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  xlarge: 'Extra large',
}

const align = (label = 'Align'): Field => ({
  kind: 'select',
  key: 'align',
  label,
  options: words(alignments, SIDES),
})

/** The settings of each kind of element, by its stored type. */
export const CONTENT_FIELDS: Record<string, readonly Field[]> = {
  section: [
    {
      kind: 'select',
      key: 'width',
      label: 'Width',
      options: words(sectionWidths, { contained: 'Contained', wide: 'Wide', full: 'Full width' }),
    },
    { kind: 'select', key: 'padding', label: 'Space inside', options: words(spacings, SPACE) },
    {
      kind: 'select',
      key: 'minHeight',
      label: 'Height',
      options: words(sectionHeights, {
        auto: 'As tall as its content',
        half: 'Half the screen',
        screen: 'The whole screen',
      }),
    },
    align('Content'),
    { kind: 'color', key: 'background', label: 'Background' },
    {
      kind: 'image',
      label: 'Background picture',
      src: 'backgroundSrc',
      mediaId: 'backgroundMediaId',
    },
    {
      kind: 'number',
      key: 'overlay',
      label: 'Darken the picture',
      min: 0,
      max: MAX_OVERLAY,
      step: 5,
      hint: 'So text over it stays readable.',
    },
  ],
  columns: [
    { kind: 'select', key: 'gap', label: 'Space between', options: words(columnGaps) },
    {
      kind: 'select',
      key: 'stackOn',
      label: 'One above another on',
      options: words(stackPoints, {
        phone: 'Phones',
        tablet: 'Tablets and phones',
        never: 'Never',
      }),
    },
    {
      kind: 'select',
      key: 'verticalAlign',
      label: 'Line up',
      options: words(alignments, {
        start: 'At the top',
        center: 'In the middle',
        end: 'At the bottom',
      }),
    },
  ],
  column: [
    {
      kind: 'number',
      key: 'width',
      label: 'Share of the row (%)',
      min: MIN_COLUMN_WIDTH,
      max: MAX_COLUMN_WIDTH,
      hint: 'Empty: an equal share.',
    },
  ],
  heading: [
    {
      kind: 'select',
      key: 'level',
      label: 'Level',
      options: [1, 2, 3, 4, 5, 6].map((n) => [String(n), `Heading ${n}`] as const),
    },
    align(),
  ],
  paragraph: [align()],
  blockquote: [],
  bulletList: [],
  orderedList: [],
  image: [
    { kind: 'image', label: 'Picture', src: 'src', mediaId: 'mediaId' },
    {
      kind: 'text',
      key: 'alt',
      label: 'What it shows (alt text)',
      max: 300,
      hint: 'Read out to people who can’t see it. Leave empty for a picture that’s only decoration.',
    },
    { kind: 'text', key: 'title', label: 'Title', max: 200 },
  ],
  buttons: [align()],
  button: [
    { kind: 'text', key: 'label', label: 'Words on the button', max: 60 },
    { kind: 'url', key: 'href', label: 'Where it goes', placeholder: '/contact or https://…' },
    { kind: 'toggle', key: 'newTab', label: 'Open in a new tab' },
    { kind: 'select', key: 'style', label: 'Look', options: words(buttonStyles) },
    { kind: 'select', key: 'size', label: 'Size', options: words(buttonSizes) },
  ],
  spacer: [{ kind: 'select', key: 'size', label: 'Height', options: words(spacerSizes) }],
  gallery: [
    {
      kind: 'number',
      key: 'columns',
      label: 'Pictures across',
      min: MIN_GALLERY_COLUMNS,
      max: MAX_GALLERY_COLUMNS,
    },
    { kind: 'select', key: 'gap', label: 'Space between', options: words(columnGaps) },
  ],
  slider: [
    {
      kind: 'select',
      key: 'aspect',
      label: 'Shape of the pictures',
      options: words(sliderAspects),
    },
  ],
  embed: [{ kind: 'video', label: 'Video' }],
  map: [
    { kind: 'place', label: 'Place' },
    { kind: 'number', key: 'zoom', label: 'Zoom', min: MIN_MAP_ZOOM, max: MAX_MAP_ZOOM },
  ],
  audio: [
    {
      kind: 'url',
      key: 'src',
      label: 'Sound file address',
      placeholder: 'https://…/recording.mp3',
    },
    { kind: 'text', key: 'title', label: 'Title', max: 200 },
  ],
  icon: [
    { kind: 'select', key: 'name', label: 'Icon', options: words(iconNames) },
    { kind: 'select', key: 'size', label: 'Size', options: words(iconSizes) },
    align(),
    { kind: 'text', key: 'label', label: 'Name for screen readers', max: 120 },
  ],
  counter: [
    { kind: 'number', key: 'value', label: 'Number', min: 0, max: 1_000_000_000_000 },
    { kind: 'text', key: 'prefix', label: 'Before it', max: 12 },
    { kind: 'text', key: 'suffix', label: 'After it', max: 12 },
    { kind: 'text', key: 'label', label: 'What it counts', max: 120 },
    align(),
  ],
  countdown: [
    { kind: 'moment', key: 'until', label: 'Counts down to', hint: 'In your own time zone.' },
    { kind: 'text', key: 'label', label: 'Words above it', max: 120 },
    { kind: 'text', key: 'done', label: 'When the time has come', max: 120 },
    align(),
  ],
  progressBar: [
    { kind: 'text', key: 'label', label: 'Label', max: 120 },
    { kind: 'number', key: 'percent', label: 'How far (%)', min: 0, max: 100 },
  ],
  notice: [
    { kind: 'select', key: 'tone', label: 'Kind', options: words(noticeTones) },
    { kind: 'text', key: 'title', label: 'Title', max: 120 },
    { kind: 'textarea', key: 'text', label: 'Message', max: 1000 },
  ],
  rating: [
    { kind: 'number', key: 'value', label: 'Stars', min: 0, max: MAX_RATING, step: 0.5 },
    { kind: 'text', key: 'label', label: 'Label', max: 120 },
  ],
  iconBox: [
    { kind: 'select', key: 'icon', label: 'Icon', options: words(iconNames) },
    { kind: 'text', key: 'title', label: 'Title', max: 120 },
    { kind: 'textarea', key: 'text', label: 'Text', max: 1000 },
    align(),
  ],
  socialLinks: [
    { kind: 'select', key: 'size', label: 'Size', options: words(iconSizes) },
    { kind: 'select', key: 'shape', label: 'Shape', options: words(socialShapes) },
    align(),
  ],
  html: [
    {
      kind: 'code',
      key: 'code',
      label: 'HTML',
      max: 20_000,
      hint: 'Runs in a frame of its own, apart from the page.',
    },
    { kind: 'number', key: 'height', label: 'Height (px)', min: 50, max: 2000 },
    { kind: 'text', key: 'title', label: 'Title for screen readers', max: 120 },
  ],
  form: [
    {
      kind: 'text',
      key: 'name',
      label: 'Form name',
      max: 100,
      hint: 'How its messages are listed in the inbox.',
    },
    { kind: 'text', key: 'submitLabel', label: 'Words on the send button', max: 40 },
  ],
  siteTitle: [{ kind: 'toggle', key: 'tagline', label: 'Show the tagline' }],
  siteMenu: [
    {
      kind: 'text',
      key: 'menu',
      label: 'Which menu',
      max: 64,
      hint: 'Its name under Settings, Menus.',
    },
    { kind: 'select', key: 'layout', label: 'Layout', options: words(['row', 'column']) },
  ],
  copyright: [
    { kind: 'text', key: 'text', label: 'Words after the year and name', max: 200 },
    align(),
  ],
  postList: [
    { kind: 'number', key: 'count', label: 'How many', min: 1, max: 24 },
    { kind: 'select', key: 'layout', label: 'Layout', options: words(['list', 'grid']) },
    { kind: 'number', key: 'columns', label: 'Columns', min: 1, max: 4 },
    { kind: 'toggle', key: 'showImage', label: 'Show pictures' },
  ],
  postTitle: [
    {
      kind: 'select',
      key: 'level',
      label: 'Level',
      options: [1, 2, 3].map((n) => [String(n), `Heading ${n}`] as const),
    },
  ],
  archiveTitle: [
    {
      kind: 'select',
      key: 'level',
      label: 'Level',
      options: [1, 2, 3].map((n) => [String(n), `Heading ${n}`] as const),
    },
  ],
  postMeta: [
    { kind: 'toggle', key: 'date', label: 'Date' },
    { kind: 'toggle', key: 'author', label: 'Author' },
    { kind: 'toggle', key: 'readingTime', label: 'Reading time' },
  ],
  tableOfContents: [
    { kind: 'number', key: 'depth', label: 'Headings down to level', min: 2, max: 6 },
  ],
  shareLinks: [
    { kind: 'select', key: 'size', label: 'Size', options: words(iconSizes) },
    { kind: 'select', key: 'shape', label: 'Shape', options: words(socialShapes) },
  ],
}

/**
 * Settings whose values are whole numbers stored as numbers, not text, so the page keeps them as the
 * renderer reads them. Everything else a select or text field changes is text.
 */
export const NUMERIC_SELECTS: ReadonlySet<string> = new Set(['level'])

/** The fields an element offers, or none for kinds that are edited only on the page or elsewhere. */
export const fieldsFor = (type: string): readonly Field[] => CONTENT_FIELDS[type] ?? []
