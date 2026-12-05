import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/**
 * For a studio or agency: a bold statement on the home page, work shown as large picture tiles, each
 * piece as a case study, and an invitation to get in touch at the foot of every page.
 */
export default defineTheme<AstroComponentFactory>({
  slug: 'agency',
  name: 'Agency',
  version: '1.0.0',
  category: 'agency',
  rtl: true,
  description:
    'For a studio or agency: a bold statement up front, work as large picture tiles, case-study pages and a “let’s work together” footer.',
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
