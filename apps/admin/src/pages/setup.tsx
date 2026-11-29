import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@funa-cms/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { call, describeError, signIn } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { useAdmin } from '../context'

/** First run: proves the visitor deployed the site, then creates its first super admin. */
export function SetupPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState({
    token: '',
    siteTitle: '',
    name: '',
    email: '',
    password: '',
    confirm: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const update = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }))

  const passwordProblem =
    form.password && form.password.length < MIN_PASSWORD_LENGTH
      ? `Use at least ${MIN_PASSWORD_LENGTH} characters`
      : null
  const confirmProblem =
    form.confirm && form.confirm !== form.password ? 'The passwords don’t match' : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (passwordProblem || confirmProblem || !form.password || form.password !== form.confirm) {
      setError('Check the password fields.')
      return
    }
    setPending(true)
    setError(null)
    try {
      await call(
        api.client.api.setup.$post({
          json: {
            token: form.token.trim(),
            name: form.name,
            email: form.email,
            password: form.password,
            ...(form.siteTitle.trim() ? { siteTitle: form.siteTitle } : {}),
          },
        }),
      )
      queryClient.setQueryData(['setup'], { needsSetup: false })
      // Straight in, rather than asking for the password just typed.
      await signIn(api, form.email, form.password)
      queryClient.removeQueries({ queryKey: ['me'] })
      // Invalidated rather than removed: the page title is already showing the defaults, and only an
      // invalidation makes a query that's on screen fetch again.
      void queryClient.invalidateQueries({ queryKey: ['settings'] })
      await navigate({ to: '/' })
    } catch (failure) {
      setError(describeError(failure))
      setPending(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-base-200 p-4">
      <form onSubmit={submit} className="card w-full max-w-md bg-base-100 shadow" noValidate>
        <div className="card-body gap-4">
          <h1 className="card-title text-2xl">Set up your site</h1>
          <p className="text-sm opacity-70">
            Create the first administrator account. You can add more people afterwards.
          </p>
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
          <Field
            label="Setup token"
            hint="Printed by the server when it first started, or the SETUP_TOKEN you configured."
            autoComplete="off"
            spellCheck={false}
            required
            value={form.token}
            onChange={update('token')}
          />
          <Field
            label="Site title"
            hint="Optional. You can change it later."
            maxLength={200}
            value={form.siteTitle}
            onChange={update('siteTitle')}
          />
          <Field
            label="Your name"
            autoComplete="name"
            required
            maxLength={100}
            value={form.name}
            onChange={update('name')}
          />
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            value={form.email}
            onChange={update('email')}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            error={passwordProblem}
            value={form.password}
            onChange={update('password')}
          />
          <Field
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            required
            maxLength={MAX_PASSWORD_LENGTH}
            error={confirmProblem}
            value={form.confirm}
            onChange={update('confirm')}
          />
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? 'Setting up…' : 'Create account'}
          </button>
        </div>
      </form>
    </main>
  )
}
