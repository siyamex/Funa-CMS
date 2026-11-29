import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { ApiRequestError, describeError, signIn } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'
import { safeRedirect } from '../redirect'

const route = getRouteApi('/sign-in')

export function SignInPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = route.useNavigate()
  const { redirect, return: returnTo, notice, error: linkError } = route.useSearch()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      await signIn(api, email, password)
      // Whatever was cached belonged to nobody, or to whoever signed in before.
      queryClient.removeQueries({ queryKey: ['me'] })
      if (returnTo !== undefined) {
        window.location.assign(safeRedirect(returnTo))
        return
      }
      await navigate({ to: safeRedirect(redirect) })
    } catch (failure) {
      setError(
        failure instanceof ApiRequestError && failure.code === 'EMAIL_NOT_VERIFIED'
          ? 'Confirm your email address first: we’ve emailed you a new link. Open it, then sign in.'
          : describeError(failure),
      )
      setPending(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-base-200 p-4">
      <form onSubmit={submit} className="card w-full max-w-sm bg-base-100 shadow" noValidate>
        <div className="card-body gap-4">
          <h1 className="card-title text-2xl">Sign in</h1>
          {notice === 'confirmed' ? (
            <p role="status" className="alert alert-success alert-soft text-sm">
              Your email address is confirmed. Sign in to carry on.
            </p>
          ) : null}
          {notice === 'password' ? (
            <p role="status" className="alert alert-success alert-soft text-sm">
              Your password is saved. Sign in with it.
            </p>
          ) : null}
          {linkError !== undefined ? (
            <p role="status" className="alert alert-warning alert-soft text-sm">
              That confirmation link has expired or was used already. Sign in, and we’ll email you a
              new one.
            </p>
          ) : null}
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign in'}
          </button>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <Link to="/forgot-password" className="link">
              Forgot your password?
            </Link>
            {settings?.accounts.signUp ? (
              <Link
                to="/sign-up"
                search={returnTo !== undefined ? { return: returnTo } : {}}
                className="link"
              >
                Create an account
              </Link>
            ) : null}
          </div>
        </div>
      </form>
    </main>
  )
}
