import type { ThemeSections } from '@funa-cms/core-sdk'
import { sectionOf } from '@funa-cms/shared'

/** The home page sections Harbor draws, and how it arranges them until the site chooses. */
export const sections: ThemeSections = {
  supports: ['intro', 'featured', 'latest', 'topics', 'cta', 'text'],
  defaults: [
    sectionOf('intro'),
    sectionOf('featured', 'featured', { title: 'Latest news', count: 3 }),
    sectionOf('latest'),
    sectionOf('topics', 'topics', { title: 'Explore topics' }),
  ],
}
