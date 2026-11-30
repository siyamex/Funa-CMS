import type { InferResponseType } from '@funa-cms/server/rpc'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Puzzle } from 'lucide-react'
import { useState } from 'react'
import { type AdminApi, call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { EmptyState, Loading, NoAccess, PageHeader } from '../components/page'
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

/** The dot beside each state, so a problem stands out at a glance. */
const stateDots: Record<string, string> = {
  active: 'bg-success',
  inactive: 'bg-base-content/25',
  failed: 'bg-error',
  blocked: 'bg-warning',
  missing: 'bg-error',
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

  if (!me) return <Loading />
  if (!allowed) {
    return (
      <NoAccess module="plugins" title="Plugins">
        Your role doesn’t include managing plugins.
      </NoAccess>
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
    <div className="flex flex-col gap-6">
      <PageHeader
        module="plugins"
        title="Plugins"
        description="Plugins are installed with the site’s code. Here you choose which of them run."
      />
      {error || active.error ? <ErrorAlert>{error ?? active.error}</ErrorAlert> : null}
      {installed.error ? <ErrorAlert>{describeError(installed.error)}</ErrorAlert> : null}
      {installed.isLoading ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card bg-base-100">
          <EmptyState icon={Puzzle} title="No plugins are installed.">
            Plugins are added to the site’s code by whoever runs it, then turned on here.
          </EmptyState>
        </div>
      ) : (
        <ul aria-label="Installed plugins" className="grid gap-4 md:grid-cols-2">
          {items.map((plugin) => {
            const isOn = (active.data ?? []).some((entry) => entry.slug === plugin.slug)
            return (
              <li
                key={plugin.slug}
                className={`card bg-base-100 transition-[border-color] ${isOn ? 'border-primary/30' : ''}`}
              >
                <div className="card-body flex-row items-start justify-between gap-4 p-5">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className={`grid size-10 shrink-0 place-items-center rounded-xl transition-colors ${isOn ? 'bg-gradient-to-br from-[#2fd0e0] to-[#1599c6] text-white' : 'bg-base-200 text-base-content/50'}`}
                    >
                      <Puzzle size={18} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {plugin.name}{' '}
                        <span className="text-xs font-normal opacity-55">{plugin.version}</span>
                      </p>
                      <p className="mt-1 flex items-center gap-1.5 text-sm">
                        <span
                          aria-hidden="true"
                          className={`size-2 shrink-0 rounded-full ${stateDots[plugin.state] ?? 'bg-base-content/25'}`}
                        />
                        {stateLabels[plugin.state] ?? plugin.state}
                      </p>
                      {plugin.message ? (
                        <p className="mt-1 text-sm break-words text-error">{plugin.message}</p>
                      ) : null}
                    </div>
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
