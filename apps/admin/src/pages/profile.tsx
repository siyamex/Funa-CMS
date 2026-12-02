import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { authRequest, describeError } from '../api'
import { ConnectedAccounts, linkedAccountsQuery } from '../components/connected-accounts'
import { ErrorAlert, Field } from '../components/form'
import { Loading, PageHeader } from '../components/page'
import { ThemeSwitcher } from '../components/theme-switcher'
import { useAdmin } from '../context'
import { meQuery, roleLabels } from '../queries'

const route = getRouteApi('/authed/profile')

/**
 * Anyone's own account: their name, their password and the services they sign in with. Roles are
 * changed by an administrator.
 */
export function ProfilePage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const returned = route.useSearch()
  const { data: me } = useQuery(meQuery(api))
  const { data: accounts } = useQuery(linkedAccountsQuery(api))
  // Someone who only ever signed in with a service has no password to change yet.
  const hasPassword =
    accounts === undefined || accounts.some((account) => account.providerId === 'credential')
  const [name, setName] = useState<string | null>(null)
  const [nameState, setNameState] = useState<{ error: string | null; saved: boolean }>({
    error: null,
    saved: false,
  })
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' })
  const [passwordState, setPasswordState] = useState<{ error: string | null; saved: boolean }>({
    error: null,
    saved: false,
  })
  const [busy, setBusy] = useState(false)

  if (!me) return <Loading />
  const shownName = name ?? me.name

  const saveName = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setNameState({ error: null, saved: false })
    try {
      await authRequest(api, 'update-user', { name: shownName.trim() })
      await queryClient.invalidateQueries({ queryKey: ['me'] })
      setName(null)
      setNameState({ error: null, saved: true })
    } catch (failure) {
      setNameState({ error: describeError(failure), saved: false })
    } finally {
      setBusy(false)
    }
  }

  const changePassword = async (event: FormEvent) => {
    event.preventDefault()
    if (passwords.next.length < MIN_PASSWORD_LENGTH) {
      setPasswordState({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters`, saved: false })
      return
    }
    if (passwords.next !== passwords.confirm) {
      setPasswordState({ error: 'The new passwords don’t match', saved: false })
      return
    }
    setBusy(true)
    setPasswordState({ error: null, saved: false })
    try {
      await authRequest(api, 'change-password', {
        currentPassword: passwords.current,
        newPassword: passwords.next,
        // Anyone who had the old password is signed out everywhere else.
        revokeOtherSessions: true,
      })
      setPasswords({ current: '', next: '', confirm: '' })
      setPasswordState({ error: null, saved: true })
    } catch (failure) {
      setPasswordState({ error: describeError(failure), saved: false })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        module="profile"
        title="Your profile"
        description={
          <>
            {me.email} · {roleLabels[me.role]}
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <form onSubmit={saveName} className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6">
            <h2 className="text-base font-semibold">Name</h2>
            {nameState.error ? <ErrorAlert>{nameState.error}</ErrorAlert> : null}
            <Field
              label="Name shown on your posts"
              required
              maxLength={100}
              value={shownName}
              onChange={(event) => {
                setName(event.target.value)
                setNameState({ error: null, saved: false })
              }}
            />
            <div className="flex items-center gap-3 border-t border-base-content/8 pt-4">
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || !shownName.trim()}
              >
                Save name
              </button>
              {nameState.saved ? (
                <span role="status" className="text-sm text-success">
                  Saved
                </span>
              ) : null}
            </div>
          </form>

          <section
            aria-labelledby="look-heading"
            className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
          >
            <div>
              <h2 id="look-heading" className="text-base font-semibold">
                How the admin looks
              </h2>
              <p className="mt-0.5 text-sm opacity-70">
                Light, dark, or whatever your device is set to. Kept in this browser.
              </p>
            </div>
            <ThemeSwitcher />
          </section>

          <ConnectedAccounts returned={returned} />
        </div>

        {hasPassword ? (
          <form
            onSubmit={changePassword}
            className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
          >
            <h2 className="text-base font-semibold">Password</h2>
            {passwordState.error ? <ErrorAlert>{passwordState.error}</ErrorAlert> : null}
            <Field
              label="Current password"
              type="password"
              autoComplete="current-password"
              required
              value={passwords.current}
              onChange={(event) => setPasswords({ ...passwords, current: event.target.value })}
            />
            <Field
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              maxLength={MAX_PASSWORD_LENGTH}
              hint={`At least ${MIN_PASSWORD_LENGTH} characters. Other devices are signed out.`}
              value={passwords.next}
              onChange={(event) => setPasswords({ ...passwords, next: event.target.value })}
            />
            <Field
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              required
              maxLength={MAX_PASSWORD_LENGTH}
              value={passwords.confirm}
              onChange={(event) => setPasswords({ ...passwords, confirm: event.target.value })}
            />
            <div className="flex items-center gap-3 border-t border-base-content/8 pt-4">
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                Change password
              </button>
              {passwordState.saved ? (
                <span role="status" className="text-sm text-success">
                  Password changed
                </span>
              ) : null}
            </div>
          </form>
        ) : (
          <section
            aria-labelledby="password-heading"
            className="card flex flex-col gap-3 bg-base-100 p-5 sm:p-6"
          >
            <h2 id="password-heading" className="text-base font-semibold">
              Password
            </h2>
            <p className="text-sm opacity-80">
              You sign in with a connected account, so you don’t have a password here. To add one,
              sign out and choose{' '}
              <Link to="/forgot-password" className="link">
                Forgot your password?
              </Link>{' '}
              on the sign-in page: we’ll email you a link to set it.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}
