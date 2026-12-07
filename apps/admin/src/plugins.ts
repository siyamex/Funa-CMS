import type { AdminPluginDefinition } from '@funa-cms/core-sdk/admin'
import { seoAdmin } from '@funa-cms/plugin-seo/admin'
import { socialSignInAdmin } from '@funa-cms/plugin-social-sign-in/admin'
import { councilPresetAdmin } from '@funa-cms/preset-council/admin'
import { newsPresetAdmin } from '@funa-cms/preset-news/admin'
import { schoolPresetAdmin } from '@funa-cms/preset-school/admin'

/**
 * The browser half of each installed plugin, the counterpart of the server's `installedPlugins`. Each
 * loads only while the site has it active.
 */
export const installedAdminPlugins: readonly AdminPluginDefinition[] = [
  seoAdmin,
  socialSignInAdmin,
  councilPresetAdmin,
  schoolPresetAdmin,
  newsPresetAdmin,
]
