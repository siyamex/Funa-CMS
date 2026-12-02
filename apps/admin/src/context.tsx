import {
  type AdminPluginDefinition,
  type AdminPluginFailure,
  loadAdminPlugins,
  type SlotRegistry,
} from '@funa-cms/core-sdk/admin'
import { createContext, useContext } from 'react'
import type { AdminApi } from './api'

export interface AdminServices {
  api: AdminApi
  slots: SlotRegistry
  /** The browser half of every installed plugin. Only active ones are loaded. */
  plugins: readonly AdminPluginDefinition[]
}

export const AdminContext = createContext<AdminServices | null>(null)

export function useAdmin(): AdminServices {
  const services = useContext(AdminContext)
  if (!services) throw new Error('useAdmin must be used inside <AdminApp>')
  return services
}

const loaded = new WeakMap<SlotRegistry, { slugs: Set<string>; failures: AdminPluginFailure[] }>()

/**
 * Sets up the admin half of each active plugin, once per registry. Safe to call on every render, and
 * under React's strict mode, which runs initialisers twice. A plugin activated later loads on its first
 * render after that.
 */
export function loadActivePlugins(
  services: AdminServices,
  activeSlugs: readonly string[],
): readonly AdminPluginFailure[] {
  const state = loaded.get(services.slots) ?? { slugs: new Set<string>(), failures: [] }
  loaded.set(services.slots, state)
  const active = new Set(activeSlugs)
  const pending = services.plugins.filter(
    (plugin) => active.has(plugin.slug) && !state.slugs.has(plugin.slug),
  )
  if (pending.length > 0) {
    for (const plugin of pending) state.slugs.add(plugin.slug)
    state.failures = [
      ...state.failures,
      ...loadAdminPlugins(pending, services.slots, (path, init) =>
        services.api.request(path, init),
      ),
    ]
  }
  return state.failures
}
