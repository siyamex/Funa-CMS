import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/** A news site in Dhivehi: right to left, in Thaana throughout, with a lead story and fresh headlines. */
export default defineTheme<AstroComponentFactory>({
  slug: 'dhivehi',
  name: 'Dhivehi News',
  version: '1.0.0',
  category: 'news',
  rtl: true,
  description:
    'A Dhivehi news site, right to left and in Thaana throughout: a dated masthead, fresh headlines, a lead story and the news by section.',
  menus: { primary: 'Sections bar', footer: 'Footer' },
  style,
  sections,
  templates: {
    index: Index,
    singular: Single,
    archive: Archive,
    '404': NotFound,
  },
})
