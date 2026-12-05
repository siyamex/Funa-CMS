import { defineTheme } from '@funa-cms/core-sdk'
import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import { sections } from './sections'
import { style } from './style'
import Archive from './templates/Archive.astro'
import Index from './templates/Index.astro'
import NotFound from './templates/NotFound.astro'
import Single from './templates/Single.astro'

/**
 * The theme a new site starts with. Templates are Astro components that take `{ page, route }`.
 * A theme only needs `index`; the rest are picked by `templateCandidates` when present.
 */
export default defineTheme<AstroComponentFactory>({
  slug: 'default',
  name: 'Default',
  version: '1.0.0',
  category: 'blog',
  rtl: true,
  description:
    'A plain, readable theme that works in any language, left-to-right or right-to-left.',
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
