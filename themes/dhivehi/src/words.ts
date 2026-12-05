/**
 * What the Dhivehi theme itself says, beside the kit's own words (`wordsFor('dv')`). Everything a
 * reader sees is in Dhivehi, written in Thaana; what the site's people write, such as headlines and
 * category names, shows as they wrote it.
 */
export const LANG = 'dv'

export const words = {
  skipToContent: 'ސީދާ ލިޔުމަށް',
  sections: 'ބައިތައް',
  breaking: 'ތާޒާ ޚަބަރު',
  contact: 'ގުޅުއްވާ',
  latest: 'އެންމެ ފަހުގެ ޚަބަރުތައް',
  topStories: 'މައި ޚަބަރުތައް',
  important: 'މުހިންމު ޚަބަރުތައް',
  otherNews: 'އެހެނިހެން ޚަބަރު',
  moreStories: 'އިތުރު ޚަބަރުތައް',
  moreToRead: 'އިތުރަށް ކިޔުމަށް',
  fromTheEditor: 'އެޑިޓަރުގެ ފަރާތުން',
  welcome: (site: string) => `${site} އަށް މަރުޙަބާ`,
  haveAStory: 'ޚަބަރެއް ހުރިތޯ؟',
  shareYourStory: 'ތިޔަ ހިސާބުގައި ހިނގާ ކަމެއް އަހަރެމެންނާ ޙިއްސާކުރައްވާ.',
  aboutTheSite: 'ސައިޓާ ބެހޭ',
  rightsReserved: 'ހުރިހާ ޙައްޤެއް ލިބިގެންވޭ',
  reporter: 'ލިޔުންތެރިޔާ',
  tags: 'ޓެގުތައް:',
  page: (page: number) => `ޞަފްޙާ ${page}`,
  search: 'ހޯދާ',
  resultsFor: (query: string) => `“${query}” ހޯދުމުގެ ނަތީޖާ`,
  noResults: 'އެއްވެސް ނަތީޖާއެއް ނުފެނުނު. އެހެން ބަސްތަކެއް ބޭނުންކޮށްލައްވާ.',
  lookingFor: 'ހޯދަން ބޭނުންވަނީ ކޮންއެއްޗެއް؟',
  nothingYet: 'މިތަނުގައި އަދި އެއްވެސް އެއްޗެއް ޝާއިޢުކޮށްފައެއް ނުވޭ.',
  notFoundKicker: 'ކުށް 404',
  notFound: 'ޞަފްޙާ ނުފެނުނު',
  notFoundText: 'މި އެޑްރެހުގައި އެއްވެސް އެއްޗެއް ނެތް. ލިޔުން ބަދަލުކުރެވިފައި ނުވަތަ ލިންކު ކުށްވެފައި ވެދާނެ.',
  backHome: 'ފުރަތަމަ ޞަފްޙާއަށް ދާން',
} as const
