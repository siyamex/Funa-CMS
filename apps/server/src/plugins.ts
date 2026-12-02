import type { PluginDefinition } from '@funa-cms/core-sdk'
import { seoPlugin } from '@funa-cms/plugin-seo/server'
import { socialSignInPlugin } from '@funa-cms/plugin-social-sign-in/server'

/**
 * Plugins available to this deployment, listed here because Workers cannot load code at runtime. Which
 * of them actually run is decided by the `plugins.active` setting.
 */
export const installedPlugins: readonly PluginDefinition[] = [seoPlugin, socialSignInPlugin]
