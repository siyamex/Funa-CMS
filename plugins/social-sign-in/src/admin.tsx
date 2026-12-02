import { type AdminRequest, defineAdminPlugin } from '@funa-cms/core-sdk/admin'
import { SocialIcon } from '@funa-cms/core-sdk/social-icons'
import { type SocialProvider, socialProviderInfo, socialProviders } from '@funa-cms/shared'
import { CheckCircle2, Copy, ExternalLink, KeyRound, Save, TriangleAlert } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import {
  defaultSocialSignInOptions,
  SOCIAL_SLUG,
  type SocialSignInOptions,
  socialSignInOptionsSchema,
} from './options'

interface ActiveEntry {
  slug: string
  options: Record<string, unknown>
}

/** Where each service stands on the server, from `GET /api/plugins/social-sign-in`. */
export interface ProviderStatus {
  id: SocialProvider
  name: string
  requested: boolean
  configured: boolean
  offered: boolean
  missing: string[]
  callbackUrl: string
  console: string
}

interface Status {
  signUp: boolean
  providers: ProviderStatus[]
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string }
    } | null
    throw new Error(body?.error?.message ?? fallback)
  }
  return (await response.json()) as T
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-ghost btn-xs"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => setCopied(true))
          .catch(() => setCopied(false))
      }}
    >
      <Copy size={12} aria-hidden="true" />
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** How to make the service's app, and the keys the server still needs. */
function SetUpSteps({ status }: { status: ProviderStatus }) {
  const env = socialProviderInfo[status.id].env
  return (
    <ol className="list-decimal space-y-2 ps-5 text-sm">
      <li>
        Make an app at{' '}
        <a className="link" href={status.console} target="_blank" rel="noreferrer noopener">
          {status.name}’s developer console
          <ExternalLink size={12} aria-hidden="true" className="ms-1 inline" />
        </a>
        .
      </li>
      <li>
        Give it this address to send people back to:
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <code className="rounded bg-base-200 px-2 py-1 text-xs break-all">
            {status.callbackUrl}
          </code>
          <CopyButton text={status.callbackUrl} label={`Copy ${status.name}’s callback address`} />
        </span>
      </li>
      <li>
        Put its keys in the server’s environment, then restart the server:
        <pre className="mt-1 overflow-x-auto rounded bg-base-200 px-3 py-2 text-xs">
          {`${env}_CLIENT_ID=…\n${env}_CLIENT_SECRET=…`}
          {status.id === 'microsoft' ? '\nMICROSOFT_TENANT_ID=common' : ''}
        </pre>
        {status.id === 'microsoft' ? (
          <span className="text-xs opacity-70">
            The tenant is optional: <code>common</code> takes any Microsoft account, or use your
            organisation’s directory ID to take only its people.
          </span>
        ) : null}
      </li>
    </ol>
  )
}

function SocialSignInSettings({ request }: { request: AdminRequest }) {
  const [entries, setEntries] = useState<ActiveEntry[] | null>(null)
  const [form, setForm] = useState<SocialSignInOptions>(defaultSocialSignInOptions)
  const [status, setStatus] = useState<Status | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadStatus = useCallback(
    async () =>
      setStatus(
        await readJson<Status>(
          await request('/api/plugins/social-sign-in'),
          'The sign-in services couldn’t be checked',
        ),
      ),
    [request],
  )

  useEffect(() => {
    let cancelled = false
    Promise.all([
      request('/api/settings/plugins.active').then((response) =>
        readJson<{ value: ActiveEntry[] }>(response, 'The settings couldn’t be read'),
      ),
      request('/api/plugins/social-sign-in').then((response) =>
        readJson<Status>(response, 'The sign-in services couldn’t be checked'),
      ),
    ])
      .then(([{ value }, current]) => {
        if (cancelled) return
        setEntries(value)
        const mine = socialSignInOptionsSchema.safeParse(
          value.find((each) => each.slug === SOCIAL_SLUG)?.options ?? {},
        )
        setForm(mine.success ? mine.data : defaultSocialSignInOptions)
        setStatus(current)
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
    }
  }, [request])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!entries) return
    setProblem(null)
    setSaved(false)
    setSaving(true)
    try {
      const options = socialSignInOptionsSchema.parse(form)
      const next = entries.some((each) => each.slug === SOCIAL_SLUG)
        ? entries.map((each) => (each.slug === SOCIAL_SLUG ? { ...each, options } : each))
        : [...entries, { slug: SOCIAL_SLUG, options }]
      await readJson(
        await request('/api/settings/plugins.active', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value: next }),
        }),
        'The settings couldn’t be saved',
      )
      setEntries(next)
      setSaved(true)
      await loadStatus()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  if (!entries && !problem) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }

  const byId = new Map((status?.providers ?? []).map((each) => [each.id, each]))
  const card = 'card flex flex-col gap-4 bg-base-100 p-5 sm:p-6'

  return (
    <form onSubmit={submit} className="flex max-w-3xl flex-col gap-6" noValidate>
      <section className={card} aria-label="About social sign-in">
        <div>
          <h2 className="text-base font-semibold">Sign in with another account</h2>
          <p className="mt-0.5 text-sm opacity-70">
            People can sign in with an account they already have. Each service needs an app you make
            on its site, and that app’s keys go in the server’s environment, never here, so they
            can’t leak from the database.
          </p>
        </div>
        {status && !status.signUp ? (
          <p className="alert alert-info alert-soft text-sm">
            This site doesn’t take new accounts, so only people who already have one here can sign
            in with a service. Turn sign-ups on with <code>ALLOW_REGISTRATION=true</code> on the
            server.
          </p>
        ) : null}
        <p className="text-sm opacity-70">
          A service’s account joins the account here with the same address only when the service has
          confirmed that address. Anyone can also connect one from their profile.
        </p>
      </section>

      <section className={card} aria-label="Services">
        <h2 className="text-base font-semibold">Services</h2>
        <ul className="flex flex-col divide-y divide-base-content/8">
          {socialProviders.map((id) => {
            const name = socialProviderInfo[id].name
            const current = byId.get(id)
            const on = form.providers[id]
            const ready = current?.configured ?? false
            return (
              <li key={id} className="flex flex-col gap-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      className="toggle toggle-primary toggle-sm"
                      checked={on}
                      onChange={(event) => {
                        setSaved(false)
                        setForm({
                          ...form,
                          providers: { ...form.providers, [id]: event.target.checked },
                        })
                      }}
                    />
                    <SocialIcon provider={id} size={20} />
                    <span className="font-medium">Offer {name}</span>
                  </label>
                  {on && ready ? (
                    <span className="badge badge-success badge-soft gap-1">
                      <CheckCircle2 size={12} aria-hidden="true" />
                      {current?.offered ? 'On the sign-in page' : 'Ready'}
                    </span>
                  ) : on && current ? (
                    <span className="badge badge-warning badge-soft gap-1">
                      <TriangleAlert size={12} aria-hidden="true" />
                      Needs its keys
                    </span>
                  ) : ready ? (
                    <span className="badge badge-ghost gap-1">
                      <KeyRound size={12} aria-hidden="true" />
                      Keys set
                    </span>
                  ) : null}
                </div>
                {on && current && !ready ? (
                  <p className="text-sm text-warning">
                    The server is missing{' '}
                    {current.missing.map((variable, index) => (
                      <span key={variable}>
                        {index > 0 ? ' and ' : ''}
                        <code>{variable}</code>
                      </span>
                    ))}
                    . It’s left off the sign-in page until they’re set.
                  </p>
                ) : null}
                {current ? (
                  <details className="rounded-box bg-base-200/50 px-3 py-2" open={on && !ready}>
                    <summary className="cursor-pointer text-sm font-medium">
                      How to set up {name}
                    </summary>
                    <div className="pt-2">
                      <SetUpSteps status={current} />
                    </div>
                  </details>
                ) : null}
              </li>
            )
          })}
        </ul>
      </section>

      {problem ? (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          {problem}
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !entries}>
          <Save size={14} aria-hidden="true" />
          {saving ? 'Saving…' : 'Save sign-in settings'}
        </button>
        {saved ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
    </form>
  )
}

/** The social sign-in plugin's admin half: a Settings tab to choose services and set them up. */
export const socialSignInAdmin = defineAdminPlugin({
  slug: SOCIAL_SLUG,
  setup({ slots, request }) {
    slots.addFill('settings:tabs', {
      id: 'settings',
      meta: { label: 'Social sign-in' },
      capability: 'plugin.manage',
      component: () => <SocialSignInSettings request={request} />,
    })
  },
})
