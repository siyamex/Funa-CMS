import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { authRequest, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { ThemeSwitcher } from '../components/theme-switcher'
import { useAdmin } from '../context'
import { meQuery, roleLabels } from '../queries'

/** Anyone's own account: their name, and their password. Roles are changed by an administrator. */
export function ProfilePage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(meQuery(api))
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

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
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
    <div className="flex max-w-xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Your profile</h1>
        <p className="opacity-70">
          {me.email} · {roleLabels[me.role]}
        </p>
      </div>

      <form onSubmit={saveName} className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Name</h2>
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
        <div className="flex items-center gap-2">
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

      <form onSubmit={changePassword} className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Password</h2>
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
        <div className="flex items-center gap-2">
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

      <section aria-labelledby="look-heading" className="flex flex-col gap-2">
        <h2 id="look-heading" className="text-lg font-semibold">
          How the admin looks
        </h2>
        <p className="text-sm opacity-70">
          Light, dark, or whatever your device is set to. Kept in this browser.
        </p>
        <ThemeSwitcher />
      </section>
    </div>
  )
}
