import { chooseTheme } from '@funa-cms/core-sdk'
import agency from '@funa-cms/theme-agency'
import defaultTheme from '@funa-cms/theme-default'
import dhivehi from '@funa-cms/theme-dhivehi'
import folio from '@funa-cms/theme-folio'
import gazette from '@funa-cms/theme-gazette'
import harbor from '@funa-cms/theme-harbor'
import store from '@funa-cms/theme-store'

/** The installed themes. To add one, install its package and list it here. */
export const themes = [defaultTheme, harbor, folio, gazette, dhivehi, store, agency]

/** Used when the site's `theme.active` setting names a theme that isn't installed. */
export const FALLBACK_THEME = 'default'

export const activeTheme = (slug: string) => chooseTheme(themes, slug, FALLBACK_THEME)
