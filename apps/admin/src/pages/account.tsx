import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useState } from 'react'
import { ApiRequestError, authRequest, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'
import { safeRedirect } from '../redirect'

/**
 * The pages for getting into an account without being signed in: asking for a link to choose a new
 * password, choosing it from that link (which invitations use too), and signing up where the site
 * allows it.
 */

/** Where an emailed link lands in the admin, on the same address the admin is served from. */
const adminPage = (path: string) => `${window.location.origin}/admin${path}`

function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-base-200 p-4">
      <div className="card w-full max-w-sm bg-base-100 shadow">
        <div className="card-body gap-4">
          <h1 className="card-title text-2xl">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  )
}

const BackToSignIn = () => (
  <Link to="/sign-in" className="link text-sm">
    Back to signing in
  </Link>
)

export function ForgotPasswordPage() {
  const { api } = useAdmin()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  if (!settings) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }
  if (!settings.accounts.email) {
    return (
      <AccountCard title="Forgot your password?">
        <p>
          This site can’t send email, so it can’t send you a link. Ask one of its administrators to
          set a new password for you.
        </p>
        <BackToSignIn />
      </AccountCard>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      await authRequest(api, 'request-password-reset', {
        email: email.trim(),
        redirectTo: adminPage('/reset-password'),
      })
      setSent(true)
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <AccountCard title="Forgot your password?">
      {sent ? (
        <p role="status">
          If there’s an account for {email.trim()}, we’ve emailed it a link to choose a new
          password. It works once, for the next 24 hours. Nothing there? Check your spam folder.
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <p className="text-sm">
            Enter the address you sign in with, and we’ll email you a link to choose a new password.
          </p>
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={pending || !email.trim()}>
            {pending ? 'Sending…' : 'Email me a link'}
          </button>
        </form>
      )}
      <BackToSignIn />
    </AccountCard>
  )
}

const resetRoute = getRouteApi('/reset-password')

/** Choosing a password from an emailed link: after forgetting one, or accepting an invitation. */
export function ResetPasswordPage() {
  const { api } = useAdmin()
  const navigate = resetRoute.useNavigate()
  const { token, error: linkError } = resetRoute.useSearch()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [expired, setExpired] = useState(false)
  const [pending, setPending] = useState(false)

  if (linkError !== undefined || !token || expired) {
    return (
      <AccountCard title="This link doesn’t work any more">
        <p>
          Links to choose a password work once, for 24 hours. Ask for a new one, and use the newest
          email.
        </p>
        <Link to="/forgot-password" className="btn btn-primary">
          Get a new link
        </Link>
        <BackToSignIn />
      </AccountCard>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }
    if (password !== again) {
      setError('The two passwords aren’t the same.')
      return
    }
    setPending(true)
    setError(null)
    try {
      await authRequest(api, 'reset-password', { newPassword: password, token })
      await navigate({ to: '/sign-in', search: { notice: 'password' } })
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.code === 'INVALID_TOKEN') setExpired(true)
      else setError(describeError(failure))
      setPending(false)
    }
  }

  return (
    <AccountCard title="Choose a password">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          maxLength={MAX_PASSWORD_LENGTH}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Field
          label="The same again"
          type="password"
          autoComplete="new-password"
          maxLength={MAX_PASSWORD_LENGTH}
          required
          value={again}
          onChange={(event) => setAgain(event.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </AccountCard>
  )
}

const signUpRoute = getRouteApi('/sign-up')

/** Making an account, where the site lets readers sign up. */
export function SignUpPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = signUpRoute.useNavigate()
  const { return: returnTo } = signUpRoute.useSearch()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [confirming, setConfirming] = useState(false)

  if (!settings) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }
  if (!settings.accounts.signUp) {
    return (
      <AccountCard title="Sign-ups are closed">
        <p>This site doesn’t take new accounts. Ask one of its administrators to add you.</p>
        <BackToSignIn />
      </AccountCard>
    )
  }
  if (confirming) {
    return (
      <AccountCard title="Check your email">
        <p role="status">
          We’ve sent a link to {form.email.trim()}. Open it to confirm the address is yours, then
          sign in. It works for the next 24 hours.
        </p>
        <BackToSignIn />
      </AccountCard>
    )
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (form.password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }
    setPending(true)
    setError(null)
    try {
      await authRequest(api, 'sign-up/email', {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        callbackURL: adminPage('/sign-in?notice=confirmed'),
      })
      if (settings.accounts.confirmEmail) {
        setConfirming(true)
        return
      }
      // Signed in straight away: whatever was cached belonged to nobody.
      queryClient.removeQueries({ queryKey: ['me'] })
      if (returnTo !== undefined) {
        window.location.assign(safeRedirect(returnTo))
        return
      }
      await navigate({ to: '/' })
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <AccountCard title="Create an account">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <Field
          label="Name"
          autoComplete="name"
          maxLength={100}
          required
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          maxLength={254}
          required
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          maxLength={MAX_PASSWORD_LENGTH}
          required
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={pending || !form.name.trim() || !form.email.trim()}
        >
          {pending ? 'Creating…' : 'Create account'}
        </button>
      </form>
      <p className="text-sm">
        Already have one?{' '}
        <Link to="/sign-in" className="link">
          Sign in
        </Link>
      </p>
    </AccountCard>
  )
}
