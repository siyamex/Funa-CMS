import {
  checkThemeFit,
  type PluginCheck,
  type PluginManifest,
  type ThemeSummary,
} from '@funa-cms/core-sdk'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  CircleAlert,
  FileArchive,
  Info,
  PackageCheck,
  ShieldAlert,
  TriangleAlert,
  Upload,
  XCircle,
} from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { type AdminApi, errorFrom } from '../api'
import { ErrorAlert } from '../components/form'
import { Section } from '../components/page'
import { useAdmin } from '../context'
import { themesQuery } from '../queries'
import { useSetting } from '../settings/use-setting'

interface Report {
  manifest: PluginManifest | null
  checks: PluginCheck[]
  fits: boolean
  installable: boolean
  installNote: string | null
}

/** Sends the package to one of the plugin routes. The typed client can't describe a file body. */
async function sendPackage(
  api: AdminApi,
  path: '/api/plugins/check' | '/api/plugins/install',
  file: File,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const form = new FormData()
  form.append('file', file, file.name)
  const response = await api.request(path, { method: 'POST', body: form })
  if (!response.ok && response.status !== 422) throw await errorFrom(response)
  return { ok: response.ok, status: response.status, body: await response.json() }
}

const LOOKS = {
  pass: { icon: CheckCircle2, tone: 'text-success', label: 'Fine' },
  warn: { icon: TriangleAlert, tone: 'text-warning', label: 'Worth a look' },
  fail: { icon: XCircle, tone: 'text-error', label: 'Needs changing' },
} as const

/**
 * Upload a plugin as a .zip. It's checked first, without running any of it: that it's built for this
 * site, that it can run here, that what it needs is here, and that the theme has what it expects. Each
 * problem says what to change. Where this server installs uploads, it can then be installed.
 */
export function AddPlugin({
  uploads,
}: {
  uploads: { platform: 'bun' | 'workers'; installsAllowed: boolean }
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const fileId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState<'check' | 'install' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installed, setInstalled] = useState<string | null>(null)
  const themes = useQuery(themesQuery(api))
  const theme = useSetting('theme.active')
  const activeTheme: ThemeSummary | undefined = themes.data?.find(
    (each) => each.slug === theme.data?.slug,
  )

  const check = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) return
    setBusy('check')
    setError(null)
    setInstalled(null)
    setReport(null)
    try {
      const { body } = await sendPackage(api, '/api/plugins/check', file)
      setReport(body as Report)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The plugin couldn’t be checked')
    } finally {
      setBusy(null)
    }
  }

  const install = async () => {
    if (!file) return
    setBusy('install')
    setError(null)
    try {
      const result = await sendPackage(api, '/api/plugins/install', file)
      const body = result.body as { report: Report; plugin?: { name: string; version: string } }
      setReport(body.report)
      if (result.ok && body.plugin) {
        setInstalled(`${body.plugin.name} ${body.plugin.version}`)
        await queryClient.invalidateQueries({ queryKey: ['plugins'] })
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The plugin couldn’t be installed')
    } finally {
      setBusy(null)
    }
  }

  // What the theme has, checked here, where the themes are known.
  const themeChecks =
    report?.manifest && activeTheme ? checkThemeFit(report.manifest, activeTheme) : []

  return (
    <Section
      title="Add a plugin"
      description="Upload a plugin as a .zip. It’s checked first, without running any of it, and you’re told what, if anything, has to change."
    >
      <form onSubmit={check} className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={fileId} className="text-sm font-medium">
            Plugin package
          </label>
          <input
            id={fileId}
            type="file"
            accept=".zip,application/zip"
            className="file-input w-full"
            disabled={busy !== null}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setReport(null)
              setInstalled(null)
              setError(null)
            }}
          />
        </div>
        <button type="submit" className="btn" disabled={!file || busy !== null}>
          <PackageCheck size={16} aria-hidden="true" />
          {busy === 'check' ? 'Checking…' : 'Check it'}
        </button>
      </form>
      {uploads.platform === 'workers' ? (
        <p className="flex items-start gap-2 rounded-xl bg-info/10 p-3 text-sm text-info">
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          This site runs on Cloudflare Workers, which can’t add code after it’s deployed. You can
          still check a plugin here, then add it to the site’s code.
        </p>
      ) : !uploads.installsAllowed ? (
        <p className="flex items-start gap-2 rounded-xl bg-base-200/70 p-3 text-sm">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 opacity-70" aria-hidden="true" />
          <span className="opacity-80">
            Checking works, but this server doesn’t install uploaded plugins: their code runs with
            the site’s full access. Whoever runs it can allow it with PLUGIN_UPLOADS=true.
          </span>
        </p>
      ) : null}
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}

      {report ? (
        <section aria-label="What the check found" className="flex flex-col gap-3">
          <div
            className={`flex items-start gap-3 rounded-xl p-4 ${report.fits ? 'bg-success/10' : 'bg-error/10'}`}
          >
            {report.fits ? (
              <CheckCircle2 size={22} className="shrink-0 text-success" aria-hidden="true" />
            ) : (
              <CircleAlert size={22} className="shrink-0 text-error" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-semibold">
                {report.manifest
                  ? `${report.manifest.name} ${report.manifest.version}`
                  : 'This package'}{' '}
                {report.fits ? 'fits this site' : 'needs changes before it can work here'}
              </p>
              {report.manifest?.description ? (
                <p className="mt-0.5 text-sm opacity-75">{report.manifest.description}</p>
              ) : null}
              {report.manifest?.author ? (
                <p className="mt-0.5 text-xs opacity-60">By {report.manifest.author}</p>
              ) : null}
            </div>
          </div>
          <ul aria-label="Checks" className="flex flex-col divide-y divide-base-content/8">
            {[...report.checks, ...themeChecks].map((each, index) => {
              const look = LOOKS[each.status]
              const Icon = look.icon
              return (
                // The same title can come twice, as for two plugins it needs.
                // biome-ignore lint/suspicious/noArrayIndexKey: the list is shown once, as given.
                <li key={index} className="flex items-start gap-3 py-3">
                  <Icon size={18} className={`mt-0.5 shrink-0 ${look.tone}`} aria-hidden="true" />
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">
                      {each.title}
                      <span className="sr-only">: {look.label}</span>
                    </p>
                    <p className="opacity-80">{each.detail}</p>
                    {each.fix ? (
                      <p className="mt-1 rounded-lg bg-base-200/70 px-3 py-2">
                        <span className="font-medium">What to do: </span>
                        {each.fix}
                      </p>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
          {!activeTheme && report.manifest?.requires.theme ? (
            <p className="text-xs opacity-60">
              The theme couldn’t be checked, as the website can’t be reached.
            </p>
          ) : null}
          {installed ? (
            <p role="status" className="alert alert-success alert-soft text-sm">
              Installed {installed}. Turn it on in the list above.
            </p>
          ) : report.installable ? (
            <button
              type="button"
              className="btn btn-primary self-start"
              disabled={busy !== null}
              onClick={() => void install()}
            >
              <Upload size={16} aria-hidden="true" />
              {busy === 'install' ? 'Installing…' : 'Install'}
            </button>
          ) : report.installNote ? (
            <p className="flex items-start gap-2 rounded-xl bg-base-200/70 p-3 text-sm">
              <FileArchive size={16} className="mt-0.5 shrink-0 opacity-70" aria-hidden="true" />
              <span className="opacity-80">{report.installNote}</span>
            </p>
          ) : null}
        </section>
      ) : null}
    </Section>
  )
}
