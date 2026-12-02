import { SocialIcon } from '@funa-cms/core-sdk/social-icons'
import { isSocialProvider, type SocialProvider, socialProviderInfo } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2, Unlink } from 'lucide-react'
import { useState } from 'react'
import {
  type AdminApi,
  authRequest,
  describeError,
  errorFrom,
  socialRedirect,
  socialSignInProblem,
} from '../api'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'
import { ErrorAlert } from './form'

/** One way into an account, as Better-Auth lists them: `credential` is the password. */
export interface LinkedAccount {
  id: string
  providerId: string
  accountId: string
}

export const linkedAccountsQuery = (api: AdminApi) => ({
  queryKey: ['me', 'accounts'] as const,
  queryFn: async (): Promise<LinkedAccount[]> => {
    const response = await api.request('/api/auth/list-accounts')
    if (!response.ok) throw await errorFrom(response)
    const rows = (await response.json()) as unknown
    if (!Array.isArray(rows)) return []
    return rows.flatMap((row: Partial<LinkedAccount>) =>
      typeof row.id === 'string' &&
      typeof row.providerId === 'string' &&
      typeof row.accountId === 'string'
        ? [{ id: row.id, providerId: row.providerId, accountId: row.accountId }]
        : [],
    )
  },
})

/**
 * The services someone can sign in with, connected or not. A service that's since been turned off
 * still shows while it's connected, so it can be disconnected.
 */
export function ConnectedAccounts({
  returned,
}: {
  /** Coming back from a service: which one was connected, or which failed and why. */
  returned: { linked?: SocialProvider; via?: SocialProvider; error?: string }
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const accounts = useQuery(linkedAccountsQuery(api))
  const [busy, setBusy] = useState<SocialProvider | null>(null)
  const [error, setError] = useState<string | null>(
    returned.via !== undefined && returned.error !== undefined
      ? socialSignInProblem(returned.error, socialProviderInfo[returned.via].name)
      : null,
  )
  const [done, setDone] = useState<string | null>(
    returned.linked !== undefined
      ? `${socialProviderInfo[returned.linked].name} is connected.`
      : null,
  )

  const offered = (settings?.accounts.social ?? []).map((service) => service.id)
  const connected = new Map<SocialProvider, LinkedAccount>()
  for (const account of accounts.data ?? []) {
    if (isSocialProvider(account.providerId)) connected.set(account.providerId, account)
  }
  const shown = [...new Set([...offered, ...connected.keys()])]
  if (shown.length === 0) return null
  const hasPassword = (accounts.data ?? []).some((account) => account.providerId === 'credential')
  const waysIn = (accounts.data ?? []).length

  const connect = async (provider: SocialProvider) => {
    setBusy(provider)
    setError(null)
    setDone(null)
    try {
      window.location.assign(
        await socialRedirect(api, 'link-social', {
          provider,
          callbackURL: `/admin/profile?linked=${provider}`,
          errorCallbackURL: `/admin/profile?via=${provider}`,
        }),
      )
    } catch (failure) {
      setError(describeError(failure))
      setBusy(null)
    }
  }

  const disconnect = async (provider: SocialProvider, account: LinkedAccount) => {
    setBusy(provider)
    setError(null)
    setDone(null)
    try {
      await authRequest(api, 'unlink-account', {
        providerId: account.providerId,
        accountId: account.accountId,
      })
      await queryClient.invalidateQueries({ queryKey: ['me', 'accounts'] })
      setDone(`${socialProviderInfo[provider].name} is disconnected.`)
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      aria-labelledby="connected-heading"
      className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
    >
      <div>
        <h2 id="connected-heading" className="text-base font-semibold">
          Connected accounts
        </h2>
        <p className="mt-0.5 text-sm opacity-70">
          Sign in with these as well as{hasPassword ? ' your password' : ' each other'}.
        </p>
      </div>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {done ? (
        <p role="status" className="alert alert-success alert-soft text-sm">
          {done}
        </p>
      ) : null}
      {accounts.isError ? <ErrorAlert>{describeError(accounts.error)}</ErrorAlert> : null}
      <ul className="flex flex-col divide-y divide-base-content/8">
        {shown.map((provider) => {
          const name = socialProviderInfo[provider].name
          const account = connected.get(provider)
          return (
            <li key={provider} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-field bg-base-200">
                  <SocialIcon provider={provider} size={20} />
                </span>
                <div className="min-w-0">
                  <p className="font-medium">{name}</p>
                  <p className="text-sm opacity-70">{account ? 'Connected' : 'Not connected'}</p>
                </div>
              </div>
              {account ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy !== null || accounts.isPending || waysIn <= 1}
                  title={waysIn <= 1 ? 'It’s your only way to sign in' : undefined}
                  aria-label={`Disconnect ${name}`}
                  onClick={() => void disconnect(provider, account)}
                >
                  <Unlink aria-hidden="true" className="size-4" />
                  Disconnect
                </button>
              ) : offered.includes(provider) ? (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busy !== null || accounts.isPending}
                  aria-label={`Connect ${name}`}
                  onClick={() => void connect(provider)}
                >
                  <Link2 aria-hidden="true" className="size-4" />
                  {busy === provider ? 'Opening…' : 'Connect'}
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
