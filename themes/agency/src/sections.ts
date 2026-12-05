import type { ThemeSections } from '@funa-cms/core-sdk'
import { sectionOf } from '@funa-cms/shared'

/** The home page sections Agency draws, and how it arranges them until the site chooses. */
export const sections: ThemeSections = {
  supports: ['intro', 'latest', 'topics', 'cta', 'text'],
  defaults: [
    sectionOf('intro'),
    sectionOf('latest', 'latest', { title: 'Selected work' }),
    sectionOf('topics', 'topics', { title: 'What we cover' }),
  ],
}
