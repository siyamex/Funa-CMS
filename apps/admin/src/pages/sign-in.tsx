import { SocialIcon } from '@funa-cms/core-sdk/social-icons'
import { type SocialProvider, socialProviderInfo } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { ApiRequestError, describeError, signIn, socialRedirect, socialSignInProblem } from '../api'
import { AuthFrame } from '../components/auth-frame'
import { ErrorAlert, Field } from '../components/form'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'
import { safeRedirect } from '../redirect'

const route = getRouteApi('/sign-in')

export function SignInPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = route.useNavigate()
  const { redirect, return: returnTo, notice, error: linkError, via } = route.useSearch()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(
    via !== undefined && linkError !== undefined
      ? socialSignInProblem(
          linkError,
          via === 'service' ? 'the service' : socialProviderInfo[via].name,
        )
      : null,
  )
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

  // A service sends people back here: where they were going if it worked, and this page if not.
  const continueWith = async (provider: SocialProvider) => {
    setPending(true)
    setError(null)
    try {
      const back = new URLSearchParams({ via: provider })
      if (redirect !== undefined) back.set('redirect', redirect)
      if (returnTo !== undefined) back.set('return', returnTo)
      window.location.assign(
        await socialRedirect(api, 'sign-in/social', {
          provider,
          callbackURL:
            returnTo !== undefined ? safeRedirect(returnTo) : `/admin${safeRedirect(redirect)}`,
          errorCallbackURL: `/admin/sign-in?${back}`,
        }),
      )
    } catch (failure) {
      setError(describeError(failure))
      setPending(false)
    }
  }
  const social = settings?.accounts.social ?? []

  return (
    <AuthFrame title="Sign in" description="Welcome back. Sign in to manage the site.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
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
        {linkError !== undefined && via === undefined ? (
          <p role="status" className="alert alert-warning alert-soft text-sm">
            That confirmation link has expired or was used already. Sign in, and we’ll email you a
            new one.
          </p>
        ) : null}
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {social.length > 0 ? (
          <>
            <ul className="flex flex-col gap-2" aria-label="Sign in with another account">
              {social.map((service) => (
                <li key={service.id}>
                  <button
                    type="button"
                    className="btn btn-outline w-full"
                    disabled={pending}
                    onClick={() => void continueWith(service.id)}
                  >
                    <SocialIcon provider={service.id} />
                    Continue with {service.name}
                  </button>
                </li>
              ))}
            </ul>
            <div className="divider my-0 text-xs opacity-70">or use your email</div>
          </>
        ) : null}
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
        <button type="submit" className="btn btn-primary mt-1" disabled={pending}>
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
      </form>
    </AuthFrame>
  )
}
