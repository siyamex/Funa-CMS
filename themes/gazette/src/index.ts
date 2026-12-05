import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/** For a magazine or news site: a masthead, a lead story, and many stories at a glance. */
export default defineTheme<AstroComponentFactory>({
  slug: 'gazette',
  name: 'Gazette',
  version: '1.0.0',
  category: 'news',
  rtl: true,
  description:
    'For a magazine or news site: a masthead with the date, a lead story above a grid of the rest, and serif reading.',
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
