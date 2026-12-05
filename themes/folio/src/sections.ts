import type { ThemeSections } from '@funa-cms/core-sdk'
import { sectionOf } from '@funa-cms/shared'

/** The home page sections Folio draws, and how it arranges them until the site chooses. */
export const sections: ThemeSections = {
  supports: ['intro', 'topics', 'latest', 'cta', 'text'],
  defaults: [sectionOf('intro'), sectionOf('topics'), sectionOf('latest')],
}
