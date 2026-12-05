import { formatDate } from '@funa-cms/core-sdk'

/**
 * The words the kit's pieces say to readers, in each language the kit speaks. A theme passes `lang`
 * to a piece to have it speak that language; without one, or for a language the kit doesn't have,
 * it speaks English. Languages are matched by their first part, so `dv` and `dv-MV` are both Dhivehi.
 */
export interface KitWords {
  /** The language's own code, for `lang` attributes. */
  code: string
  untitled: string
  menu: string
  mainMenu: string
  showUnder: (label: string) => string
  home: string
  search: string
  searchPlaceholder: string
  searchTheSite: string
  pages: string
  newer: string
  older: string
  page: (page: number) => string
  previousPost: string
  nextPost: string
  morePosts: string
  aboutTheAuthor: string
  writtenBy: string
  moreFrom: (name: string) => string
  backToTop: string
  latestPosts: string
  topics: string
  postCount: (count: number) => string
  keepReading: string
  share: string
  shareOn: (network: string) => string
  email: string
  copyLink: string
  copied: string
  copyFailed: string
  readingTime: (minutes: number) => string
  previewDraft: string
  previewLook: string
  comments: CommentWords
}

/** What the comments say, on the page and from the form's script. */
export interface CommentWords {
  heading: (total: number) => string
  moreReplies: string
  pagesLabel: string
  earlier: string
  later: string
  pageOf: (page: number, total: number) => string
  closed: string
  leave: string
  replyTo: (name: string | null) => string
  cancelReply: string
  /** "Please sign in to comment", around the link to sign in. */
  signIn: { before: string; link: string; after: string }
  comment: string
  name: string
  email: string
  neverShown: string
  website: string
  optional: string
  trap: string
  post: string
  reply: string
  replyToName: (name: string) => string
  commentingAs: (name: string) => string
  errors: Record<string, string>
  genericError: string
  notices: { pending: string; approved: string }
}

const english: KitWords = {
  code: 'en',
  untitled: 'Untitled',
  menu: 'Menu',
  mainMenu: 'Main',
  showUnder: (label) => `${label}: show the links under it`,
  home: 'Home',
  search: 'Search',
  searchPlaceholder: 'Search…',
  searchTheSite: 'Search the site',
  pages: 'Pages',
  newer: 'Newer',
  older: 'Older',
  page: (page) => `Page ${page}`,
  previousPost: 'Previous',
  nextPost: 'Next',
  morePosts: 'More posts',
  aboutTheAuthor: 'About the author',
  writtenBy: 'Written by',
  moreFrom: (name) => `More from ${name}`,
  backToTop: 'Back to top',
  latestPosts: 'Latest posts',
  topics: 'Topics',
  postCount: (count) => (count === 1 ? ' post' : ' posts'),
  keepReading: 'Keep reading',
  share: 'Share',
  shareOn: (network) => `Share on ${network}`,
  email: 'Email',
  copyLink: 'Copy link',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy',
  readingTime: (minutes) => `${Math.max(1, minutes)} min read`,
  previewDraft: 'Preview: this is how the page will look. It isn’t public yet.',
  previewLook: 'Preview: a look that isn’t saved yet.',
  comments: {
    heading: (total) =>
      total === 0 ? 'Comments' : total === 1 ? '1 comment' : `${total} comments`,
    moreReplies: 'This page has more replies than can be shown here.',
    pagesLabel: 'Comment pages',
    earlier: 'Earlier comments',
    later: 'Later comments',
    pageOf: (page, total) => `Page ${page} of ${total}`,
    closed: 'Comments are closed.',
    leave: 'Leave a comment',
    replyTo: (name) => (name ? `Reply to ${name}` : 'Reply to a comment'),
    cancelReply: 'Cancel reply',
    signIn: { before: 'Please ', link: 'sign in', after: ' to comment.' },
    comment: 'Comment',
    name: 'Name',
    email: 'Email',
    neverShown: '(never shown)',
    website: 'Website',
    optional: '(optional)',
    trap: 'Leave this empty',
    post: 'Post comment',
    reply: 'Reply',
    replyToName: (name) => ` to ${name}`,
    commentingAs: (name) => `Commenting as ${name}.`,
    errors: {
      invalid_comment:
        'Please check the form: a comment, your name and a valid email address are needed.',
      author_required: 'Please give your name and email address.',
      rate_limited: 'You’re commenting very quickly. Please wait a minute and try again.',
      duplicate_comment: 'You’ve already posted that comment.',
      comments_closed: 'Comments are closed on this post.',
      unauthenticated: 'Please sign in to comment.',
      parent_not_found: 'The comment you replied to is no longer there.',
      thread_too_deep: 'That conversation can’t go any deeper. Please reply further up.',
    },
    genericError: 'Your comment couldn’t be posted. Please try again.',
    notices: {
      pending: 'Thank you. Your comment will appear once it has been approved.',
      approved: 'Thank you. Your comment has been posted.',
    },
  },
}

/** Dhivehi, written in Thaana, read right to left. */
const dhivehi: KitWords = {
  code: 'dv',
  untitled: 'ސުރުޚީއެއް ނެތް',
  menu: 'މެނޫ',
  mainMenu: 'މައި މެނޫ',
  showUnder: (label) => `${label}: ތިރީގައިވާ ލިންކުތައް ދައްކާ`,
  home: 'ފުރަތަމަ ޞަފްޙާ',
  search: 'ހޯދާ',
  searchPlaceholder: 'ހޯދާ…',
  searchTheSite: 'ސައިޓުގައި ހޯދާ',
  pages: 'ޞަފްޙާތައް',
  newer: 'އާ ލިޔުންތައް',
  older: 'ކުރީގެ ލިޔުންތައް',
  page: (page) => `ޞަފްޙާ ${page}`,
  previousPost: 'ކުރީގެ ލިޔުން',
  nextPost: 'ދެން އޮތް ލިޔުން',
  morePosts: 'އިތުރު ލިޔުންތައް',
  aboutTheAuthor: 'ލިޔުންތެރިޔާގެ ތަޢާރަފު',
  writtenBy: 'ލިޔުނީ',
  moreFrom: (name) => `${name} ލިޔުއްވި އިތުރު ލިޔުންތައް`,
  backToTop: 'މައްޗަށް',
  latestPosts: 'އެންމެ ފަހުގެ ލިޔުންތައް',
  topics: 'މައުޟޫޢުތައް',
  postCount: () => ' ލިޔުން',
  keepReading: 'އިތުރަށް ކިޔާލައްވާ',
  share: 'ޙިއްސާކުރައްވާ',
  shareOn: (network) => `${network} ގައި ޙިއްސާކުރައްވާ`,
  email: 'އީމެއިލް',
  copyLink: 'ލިންކު ކޮޕީކުރައްވާ',
  copied: 'ކޮޕީކުރެވިއްޖެ',
  copyFailed: 'ކޮޕީ ނުކުރެވުނު',
  readingTime: (minutes) => `${Math.max(1, minutes)} މިނިޓުގެ ކިޔުމެއް`,
  previewDraft: 'ޕްރިވިއު: މި ޞަފްޙާ ފެންނާނީ މިގޮތަށް. އަދި ޢާންމުކޮށްފައެއް ނުވޭ.',
  previewLook: 'ޕްރިވިއު: އަދި ސޭވްނުކުރާ ޑިޒައިނެއް.',
  comments: {
    heading: (total) => (total === 0 ? 'ޚިޔާލުތައް' : `${total} ޚިޔާލު`),
    moreReplies: 'މި ޞަފްޙާގައި ދައްކާލެވޭ ވަރަށްވުރެ ގިނަ ޖަވާބުތައް އެބައޮތް.',
    pagesLabel: 'ޚިޔާލުގެ ޞަފްޙާތައް',
    earlier: 'ކުރީގެ ޚިޔާލުތައް',
    later: 'ފަހުގެ ޚިޔާލުތައް',
    pageOf: (page, total) => `ޞަފްޙާ ${page} / ${total}`,
    closed: 'ޚިޔާލު ފާޅުކުރުން ބަންދުކުރެވިފައި.',
    leave: 'ޚިޔާލު ފާޅުކުރައްވާ',
    replyTo: (name) => (name ? `${name} އަށް ޖަވާބުދެއްވާ` : 'ޚިޔާލަކަށް ޖަވާބުދެއްވާ'),
    cancelReply: 'ޖަވާބު ކެންސަލްކުރައްވާ',
    signIn: { before: 'ޚިޔާލު ފާޅުކުރެއްވުމަށް ', link: 'ސައިން އިން', after: ' ކުރައްވާ.' },
    comment: 'ޚިޔާލު',
    name: 'ނަން',
    email: 'އީމެއިލް',
    neverShown: '(ދައްކާކަށް ނުލާނެ)',
    website: 'ވެބްސައިޓް',
    optional: '(ލާޒިމެއް ނޫން)',
    trap: 'މި ހުސްކޮށް ބާއްވާ',
    post: 'ފޮނުވާ',
    reply: 'ޖަވާބުދެއްވާ',
    replyToName: (name) => ` (${name})`,
    commentingAs: (name) => `${name} ގެ ގޮތުގައި ޚިޔާލު ފާޅުކުރަނީ.`,
    errors: {
      invalid_comment: 'ފޯމު ބައްލަވާ: ޚިޔާލު، ނަމާއި ރަނގަޅު އީމެއިލް އެޑްރެހެއް ބޭނުންވޭ.',
      author_required: 'ނަމާއި އީމެއިލް އެޑްރެސް ދެއްވާ.',
      rate_limited: 'ވަރަށް އަވަހަށް ޚިޔާލު ފޮނުވެނީ. އެއް މިނިޓު ފަހުން އަލުން މަސައްކަތްކުރައްވާ.',
      duplicate_comment: 'މި ޚިޔާލު ކުރިން ވެސް ފޮނުވާފައިވޭ.',
      comments_closed: 'މި ލިޔުމަށް ޚިޔާލު ފާޅުކުރުން ބަންދުކުރެވިފައިވޭ.',
      unauthenticated: 'ޚިޔާލު ފާޅުކުރެއްވުމަށް ސައިން އިން ކުރައްވާ.',
      parent_not_found: 'ޖަވާބުދެއްވި ޚިޔާލު މިހާރު ނެތް.',
      thread_too_deep: 'މި ވާހަކައަށް އިތުރަށް ޖަވާބެއް ނުދެވޭނެ. މަތީގައިވާ ޚިޔާލަކަށް ޖަވާބުދެއްވާ.',
    },
    genericError: 'ޚިޔާލު ނުފޮނުވުނު. އަލުން މަސައްކަތްކުރައްވާ.',
    notices: {
      pending: 'ޝުކުރިއްޔާ. ޚިޔާލު ފެންނާނީ އެޕްރޫވްކުރުމަށްފަހު.',
      approved: 'ޝުކުރިއްޔާ. ޚިޔާލު ޝާއިޢުކުރެވިއްޖެ.',
    },
  },
}

const LANGUAGES: Record<string, KitWords> = { en: english, dv: dhivehi }

/** The words for a language, by its code such as `dv` or `dv-MV`; English for any other. */
export function wordsFor(lang?: string | null): KitWords {
  const base = (lang ?? '').toLowerCase().split(/[-_]/)[0] ?? ''
  return LANGUAGES[base] ?? english
}

const DHIVEHI_MONTHS = [
  'ޖަނަވަރީ',
  'ފެބުރުއަރީ',
  'މާރިޗު',
  'އޭޕްރީލް',
  'މެއި',
  'ޖޫން',
  'ޖުލައި',
  'އޮގަސްޓު',
  'ސެޕްޓެންބަރު',
  'އޮކްޓޫބަރު',
  'ނޮވެންބަރު',
  'ޑިސެންބަރު',
] as const

const DHIVEHI_DAYS = ['އާދިއްތަ', 'ހޯމަ', 'އަންގާރަ', 'ބުދަ', 'ބުރާސްފަތި', 'ހުކުރު', 'ހޮނިހިރު'] as const

/** The day, month, year and weekday of a moment in a time zone, or in UTC if the zone isn't one. */
function partsIn(
  date: Date,
  timeZone: string,
): { day: number; month: number; year: number; weekday: number } {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
    }).formatToParts(date)
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
    return {
      day: Number(get('day')),
      month: Number(get('month')),
      year: Number(get('year')),
      weekday,
    }
  }
  try {
    return read(timeZone)
  } catch {
    return read('UTC')
  }
}

/**
 * A date as readers of the language write it, in the site's time zone: "5 ޑިސެންބަރު 2026" in
 * Dhivehi, which the browsers' own date formats don't have, and the site's own format otherwise.
 * With `weekday`, the day's name comes first, as a newspaper dates its front page.
 */
export function dateFor(
  iso: string,
  site: { locale: string; timezone: string },
  lang?: string | null,
  options: { weekday?: boolean } = {},
): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (wordsFor(lang).code !== 'dv') {
    const plain = formatDate(iso, site.locale, site.timezone)
    if (!options.weekday) return plain
    try {
      const day = new Intl.DateTimeFormat(site.locale, {
        weekday: 'long',
        timeZone: site.timezone,
      }).format(date)
      return `${day}, ${plain}`
    } catch {
      return plain
    }
  }
  const { day, month, year, weekday } = partsIn(date, site.timezone)
  const written = `${day} ${DHIVEHI_MONTHS[month - 1] ?? ''} ${year}`
  return options.weekday && weekday >= 0 ? `${DHIVEHI_DAYS[weekday]}، ${written}` : written
}
