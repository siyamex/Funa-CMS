import type { ThemeSections } from '@funa-cms/core-sdk'
import { sectionOf } from '@funa-cms/shared'
import { words } from './words'

/** The home page sections the Dhivehi theme draws, and how it arranges them until the site chooses. */
export const sections: ThemeSections = {
  supports: ['intro', 'featured', 'latest', 'topics', 'cta', 'text'],
  defaults: [
    sectionOf('featured', 'featured', { title: words.important, count: 4 }),
    sectionOf('latest', 'latest', { title: words.latest }),
    sectionOf('topics', 'topics', { title: words.sections }),
  ],
}
