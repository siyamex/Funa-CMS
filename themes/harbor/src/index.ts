import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/**
 * For a business or a product: a sticky header, a bold band at the top of each page, news in cards,
 * and a footer with the site's details. Made for pages built with the page builder.
 */
export default defineTheme<AstroComponentFactory>({
  slug: 'harbor',
  name: 'Harbor',
  version: '1.0.0',
  category: 'business',
  rtl: true,
  description:
    'For a business or product: a sticky header, bold page headings, news in cards and a dark footer. Made for pages built in sections.',
  menus: { primary: 'Main menu', footer: 'Footer' },
  style,
  sections,
  templates: {
    index: Index,
    singular: Single,
    archive: Archive,
    '404': NotFound,
  },
})
