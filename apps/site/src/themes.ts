import { chooseTheme } from '@funa-cms/core-sdk'
import defaultTheme from '@funa-cms/theme-default'
import folio from '@funa-cms/theme-folio'
import gazette from '@funa-cms/theme-gazette'
import harbor from '@funa-cms/theme-harbor'

/** The installed themes. To add one, install its package and list it here. */
export const themes = [defaultTheme, harbor, folio, gazette]

/** Used when the site's `theme.active` setting names a theme that isn't installed. */
export const FALLBACK_THEME = 'default'

export const activeTheme = (slug: string) => chooseTheme(themes, slug, FALLBACK_THEME)
