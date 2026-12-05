import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/** For showing work: quiet type, and everything listed as image tiles. */
export default defineTheme<AstroComponentFactory>({
  slug: 'folio',
  name: 'Folio',
  version: '1.0.0',
  category: 'portfolio',
  rtl: true,
  description:
    'For a portfolio: quiet type, work listed as image tiles, and each piece shown large. Featured images matter here.',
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
