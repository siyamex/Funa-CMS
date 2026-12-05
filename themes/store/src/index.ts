import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/**
 * For a shop or a catalogue: a banner on the home page, posts shown as product cards with their
 * picture first, and each one on a page of its own beside a large image. Featured images matter here.
 */
export default defineTheme<AstroComponentFactory>({
  slug: 'store',
  name: 'Store',
  version: '1.0.0',
  category: 'shop',
  rtl: true,
  description:
    'For a shop or catalogue: a banner on the home page, products as picture-first cards, and each product on a page of its own. Featured images matter here.',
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
