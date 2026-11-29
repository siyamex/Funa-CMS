import type { AdminPluginDefinition } from '@funa-cms/core-sdk/admin'

/**
 * The browser half of each installed plugin, the counterpart of the server's `installedPlugins`. Each
 * loads only while the site has it active.
 */
export const installedAdminPlugins: readonly AdminPluginDefinition[] = []
