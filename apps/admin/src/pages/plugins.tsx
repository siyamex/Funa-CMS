import type { InferResponseType } from '@funa-cms/server/rpc'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type AdminApi, call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { useAdmin } from '../context'
import { hasCapability, meQuery } from '../queries'
import { useSetting } from '../settings/use-setting'

type InstalledPlugin = InferResponseType<
  AdminApi['client']['api']['plugins']['$get'],
  200
>['items'][number]

const stateLabels: Record<string, string> = {
  active: 'Active',
  inactive: 'Inactive',
  failed: 'Failed to start',
  blocked: 'Waiting for a plugin it needs',
  missing: 'Not installed',
}

/**
 * Plugins installed with the site. Turning one on or off changes the `plugins.active` setting, which
 * every server and Worker picks up within half a minute, and this one at once.
 */
export function PluginsPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(meQuery(api))
  const allowed = !!me && hasCapability(me, 'plugin.manage')
  const installed = useQuery({
    queryKey: ['plugins'],
    queryFn: async () => (await call(api.client.api.plugins.$get())).items,
    enabled: allowed,
  })
  const active = useSetting('plugins.active')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!allowed) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Plugins</h1>
        <p>Your role doesn’t include managing plugins.</p>
      </div>
    )
  }

  const toggle = async (plugin: InstalledPlugin) => {
    const current = active.data ?? []
    const isOn = current.some((entry) => entry.slug === plugin.slug)
    // Turning a plugin off and on again keeps its options, since they live in the same list.
    const next = isOn
      ? current.filter((entry) => entry.slug !== plugin.slug)
      : [...current, { slug: plugin.slug, options: {} }]
    setBusy(plugin.slug)
    setError(null)
    const saved = await active.save(next)
    if (saved) {
      // The server rebuilds its plugins on the next request, which this refetch is.
      await queryClient.invalidateQueries({ queryKey: ['plugins'] })
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      await queryClient.invalidateQueries({ queryKey: ['post-types'] })
      await queryClient.invalidateQueries({ queryKey: ['taxonomies'] })
    }
    // A failed save shows through the error the hook sets.
    setBusy(null)
  }

  const items = installed.data ?? []
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Plugins</h1>
      <p className="text-sm opacity-70">
        Plugins are installed with the site’s code. Here you choose which of them run.
      </p>
      {error || active.error ? <ErrorAlert>{error ?? active.error}</ErrorAlert> : null}
      {installed.error ? <ErrorAlert>{describeError(installed.error)}</ErrorAlert> : null}
      {installed.isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : items.length === 0 ? (
        <p className="py-8 text-center opacity-70">No plugins are installed.</p>
      ) : (
        <ul aria-label="Installed plugins" className="flex flex-col gap-3">
          {items.map((plugin) => {
            const isOn = (active.data ?? []).some((entry) => entry.slug === plugin.slug)
            return (
              <li key={plugin.slug} className="card bg-base-100 shadow-sm">
                <div className="card-body flex-row flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="font-medium">
                      {plugin.name} <span className="text-xs opacity-60">{plugin.version}</span>
                    </p>
                    <p className="text-sm">
                      {stateLabels[plugin.state] ?? plugin.state}
                      {plugin.message ? (
                        <span className="text-error"> · {plugin.message}</span>
                      ) : null}
                    </p>
                  </div>
                  <label className="label cursor-pointer gap-2">
                    <input
                      type="checkbox"
                      className="toggle toggle-primary"
                      checked={isOn}
                      disabled={busy !== null || active.data === undefined}
                      aria-label={`${isOn ? 'Turn off' : 'Turn on'} ${plugin.name}`}
                      onChange={() => void toggle(plugin)}
                    />
                  </label>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
