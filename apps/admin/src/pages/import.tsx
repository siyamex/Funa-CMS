import type { ImportCounts, ImportEvent, ImportReport, ImportTally } from '@funa-cms/server/rpc'
import { type Role, roleSchema } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileCode2, ServerCog, Upload } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { type AdminApi, ApiRequestError, describeError, errorFrom } from '../api'
import { ErrorAlert } from '../components/form'
import { Loading, NoAccess, PageHeader } from '../components/page'
import { SampleContentCard } from '../components/sample-content'
import { useAdmin } from '../context'
import { hasCapability, meQuery, roleLabels } from '../queries'

const IMPORT_ROLES = ['author', 'editor', 'contributor', 'subscriber'] as const satisfies Role[]

const roleHints: Record<(typeof IMPORT_ROLES)[number], string> = {
  author: 'They can publish and manage their own posts.',
  editor: 'They can publish and manage everyone’s posts.',
  contributor: 'They can write, but need someone to publish.',
  subscriber: 'They can sign in and comment, nothing more.',
}

const LOST =
  'The connection to the server was lost before the import finished. Whatever came in stays: run it again to carry on.'

/**
 * Sends the export and reads the server's stream of progress, one JSON line at a time, until the
 * report. Throws `ApiRequestError` when the server refuses it or the import stops.
 */
export async function runImport(
  api: AdminApi,
  form: FormData,
  onProgress: (counts: ImportCounts) => void,
  path: '/api/import/wxr' | '/api/import/site' = '/api/import/wxr',
): Promise<ImportReport> {
  const response = await api.request(path, { method: 'POST', body: form })
  if (!response.ok) {
    const error = await errorFrom(response)
    if (error.code === 'body_too_large' || error.code === 'file_too_large') {
      throw new ApiRequestError(error.status, error.code, 'The export is too large to upload.')
    }
    throw error
  }
  if (!response.body) throw new ApiRequestError(0, 'connection_lost', LOST)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  const handle = (line: string): ImportReport | null => {
    if (!line.trim()) return null
    const event = JSON.parse(line) as ImportEvent
    if (event.type === 'progress') onProgress(event.counts)
    else if (event.type === 'error') throw new ApiRequestError(500, 'import_failed', event.message)
    else return event.report
    return null
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffered += value
      const lines = buffered.split('\n')
      buffered = lines.pop() ?? ''
      for (const line of lines) {
        const report = handle(line)
        if (report) return report
      }
    }
    const report = handle(buffered)
    if (report) return report
  } catch (error) {
    if (error instanceof ApiRequestError) throw error
  } finally {
    reader.releaseLock()
  }
  throw new ApiRequestError(0, 'connection_lost', LOST)
}

const ROWS = [
  ['users', 'People'],
  ['terms', 'Categories, tags and other terms'],
  ['posts', 'Posts and pages'],
  ['comments', 'Comments'],
  ['menus', 'Menus'],
  ['media', 'Files'],
] as const

function describeTally(tally: ImportTally): string {
  const parts = [`${tally.imported} imported`]
  if (tally.existing > 0) parts.push(`${tally.existing} already here`)
  if (tally.skipped > 0) parts.push(`${tally.skipped} left out`)
  return parts.join(', ')
}

function Counts({ counts, caption }: { counts: ImportCounts; caption: string }) {
  return (
    <table className="table table-sm">
      <caption className="text-start text-sm font-medium">{caption}</caption>
      <tbody>
        {ROWS.map(([key, label]) => (
          <tr key={key}>
            <th scope="row" className="font-normal">
              {label}
            </th>
            <td>{describeTally(counts[key])}</td>
          </tr>
        ))}
        <tr>
          <th scope="row" className="font-normal">
            Old addresses
          </th>
          <td>
            {counts.redirects} {counts.redirects === 1 ? 'redirect' : 'redirects'} added
          </td>
        </tr>
      </tbody>
    </table>
  )
}

function Report({
  report,
  label = 'Import report',
  from = 'the export',
}: {
  report: ImportReport
  label?: string
  from?: string
}) {
  const skipped = Object.entries(report.skipped)
  const notes = report.notes
  const origin = report.source.replace(/^(?:wxr|site):/, '')
  return (
    <section aria-label={label} className="flex flex-col gap-4">
      <div role="status" className="alert alert-success alert-soft">
        <span>Imported from {origin === 'unknown' ? 'the export' : origin}.</span>
      </div>
      <Counts counts={report} caption="What came across" />
      {report.settings.length > 0 ? (
        <p className="text-sm">
          Site settings taken from {from}: {report.settings.join(', ')}.
        </p>
      ) : null}
      {skipped.length > 0 ? (
        <div>
          <h2 className="text-lg font-semibold">Left out</h2>
          <ul aria-label="Left out" className="list-disc ps-6 text-sm">
            {skipped.map(([reason, count]) => (
              <li key={reason}>
                {reason}: {count}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notes.length > 0 ? (
        <div>
          <h2 className="text-lg font-semibold">Notes ({notes.length + report.moreNotes})</h2>
          <ul aria-label="Notes" className="flex flex-col gap-1 text-sm">
            {notes.map((note, index) => (
              // Notes can repeat word for word, so their place in the list keeps them apart.
              // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders.
              <li key={index}>
                {note.subject ? <strong>{note.subject}: </strong> : null}
                {note.message}
                {note.link ? <span className="opacity-70 break-all"> ({note.link})</span> : null}
              </li>
            ))}
          </ul>
          {report.moreNotes > 0 ? (
            <p className="text-sm opacity-70">
              {report.moreNotes} more notes weren’t kept. The command-line import can save them all.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** Progress while an import runs. */
function Running({ progress }: { progress: ImportCounts | null }) {
  return (
    <section
      aria-label="Import progress"
      className="flex flex-col gap-2 rounded-xl bg-base-200/70 p-4"
    >
      <progress className="progress progress-primary w-full" aria-label="Importing" />
      <p className="text-sm">
        Keep this page open until it finishes. If it stops, run it again: it picks up where it left
        off.
      </p>
      {progress ? <Counts counts={progress} caption="So far" /> : null}
    </section>
  )
}

/**
 * Downloads the whole site as one file. It's fetched rather than linked, so the admin's sign-in goes
 * with it wherever the API is.
 */
function ExportSite() {
  const { api } = useAdmin()
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const download = async () => {
    setState('working')
    setError(null)
    try {
      const response = await api.request('/api/export/site')
      if (!response.ok) throw await errorFrom(response)
      const blob = await response.blob()
      const name =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        'site-export.json'
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Revoked a moment later, once the browser has started saving it.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setState('done')
    } catch (failure) {
      setError(describeError(failure))
      setState('idle')
    }
  }
  return (
    <section
      aria-labelledby="export-heading"
      className="card flex flex-col gap-5 bg-base-100 p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-info/12 text-info"
        >
          <Download size={18} />
        </span>
        <div className="min-w-0">
          <h2 id="export-heading" className="text-lg font-semibold">
            Export this site
          </h2>
        </div>
      </div>
      <p className="text-sm opacity-80">
        One file with everything needed to move the site to another server, or to keep a copy:
        settings, menus, posts and pages of every kind with their drafts, categories and tags,
        comments, the people who wrote them, and the media library’s details. The files themselves
        stay here and are fetched from this site when the export is imported, so keep it running
        until then. Passwords, what’s sent with forms, and plugins’ settings aren’t included.
      </p>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn"
          disabled={state === 'working'}
          onClick={() => void download()}
        >
          <Download size={16} aria-hidden="true" />
          {state === 'working' ? 'Exporting…' : 'Download the export'}
        </button>
        {state === 'done' ? (
          <span role="status" className="text-sm text-success">
            Downloaded
          </span>
        ) : null}
      </div>
    </section>
  )
}

/** Another Funa CMS site's export, brought in here. */
function ImportSite() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const fileId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [settings, setSettings] = useState(true)
  const [media, setMedia] = useState(true)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<ImportCounts | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) {
      setError('Choose the site export first.')
      return
    }
    const form = new FormData()
    form.append('file', file, file.name)
    form.append('settings', String(settings))
    form.append('media', String(media))
    setRunning(true)
    setError(null)
    setReport(null)
    setProgress(null)
    try {
      setReport(await runImport(api, form, setProgress, '/api/import/site'))
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setRunning(false)
      // Posts, people, menus and settings may all have changed.
      await queryClient.invalidateQueries()
    }
  }

  return (
    <section
      aria-labelledby="site-import-heading"
      className="card flex flex-col gap-5 bg-base-100 p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary"
        >
          <ServerCog size={18} />
        </span>
        <div className="min-w-0">
          <h2 id="site-import-heading" className="text-lg font-semibold">
            Import another site
          </h2>
          <p className="mt-0.5 text-sm opacity-80">
            An export from another Funa CMS site, made above on that site. Everything keeps its
            place: what’s here already stays as it is, and running it again brings in only what’s
            new.
          </p>
        </div>
      </div>
      <form className="flex flex-col gap-4" onSubmit={submit} aria-busy={running}>
        <div className="flex flex-col gap-1">
          <label htmlFor={fileId} className="text-sm font-medium">
            Site export file
          </label>
          <input
            id={fileId}
            type="file"
            accept=".json,application/json"
            className="file-input w-full"
            disabled={running}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary mt-0.5"
            checked={settings}
            disabled={running}
            onChange={(event) => setSettings(event.target.checked)}
          />
          Use its settings: title, menus, theme and look, home page, comments and custom CSS
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary mt-0.5"
            checked={media}
            disabled={running}
            onChange={(event) => setMedia(event.target.checked)}
          />
          Bring in files, downloaded from the old site
        </label>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <div>
          <button type="submit" className="btn btn-primary" disabled={running}>
            <Upload size={16} aria-hidden="true" />
            {running ? 'Importing…' : 'Import the site'}
          </button>
        </div>
      </form>
      {running ? <Running progress={progress} /> : null}
      {report ? <Report report={report} label="Site import report" from="the export" /> : null}
    </section>
  )
}

/**
 * Tools › Import and export: the whole site to a file and back, and an old site's WXR export brought
 * in, each showing progress and then what happened.
 */
export function ImportPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))

  if (!me) return <Loading />
  const canImport = hasCapability(me, 'import.run')
  const canExport = hasCapability(me, 'site.export')
  if (!canImport && !canExport) {
    return (
      <NoAccess module="import" title="Import and export">
        Your role doesn’t include importing content.
      </NoAccess>
    )
  }
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        module="import"
        title="Import and export"
        description="Move the whole site to another server, keep a copy, or bring in an old blog."
      />
      {canExport ? <ExportSite /> : null}
      {canImport ? <ImportSite /> : null}
      {canImport ? <ImportWxr /> : null}
      {canImport && hasCapability(me, 'settings.manage') ? <SampleContentCard /> : null}
    </div>
  )
}

/** An old site's WXR export, brought in here. */
function ImportWxr() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const fileId = useId()
  const roleId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [role, setRole] = useState<(typeof IMPORT_ROLES)[number]>('author')
  const [media, setMedia] = useState(true)
  const [pingbacks, setPingbacks] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<ImportCounts | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) {
      setError('Choose the export file first.')
      return
    }
    const form = new FormData()
    form.append('file', file, file.name)
    form.append('role', role)
    form.append('media', String(media))
    form.append('pingbacks', String(pingbacks))
    setRunning(true)
    setError(null)
    setReport(null)
    setProgress(null)
    try {
      setReport(await runImport(api, form, setProgress))
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setRunning(false)
      // Posts, people, menus and settings may all have changed.
      await queryClient.invalidateQueries()
    }
  }

  return (
    <section
      aria-labelledby="wxr-heading"
      className="card flex flex-col gap-5 bg-base-100 p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-warning/12 text-warning"
        >
          <FileCode2 size={18} />
        </span>
        <div className="min-w-0">
          <h2 id="wxr-heading" className="text-lg font-semibold">
            Import a WXR export
          </h2>
          <p className="mt-0.5 text-sm opacity-80">
            On the old site, export all its content as a WXR file, the XML export most blogging
            platforms make, and download it. Then choose it here. Running it again, with the same
            file or a newer one, brings in only what’s new.
          </p>
        </div>
      </div>

      <form className="flex flex-col gap-4" onSubmit={submit} aria-busy={running}>
        <div className="flex flex-col gap-1">
          <label htmlFor={fileId} className="text-sm font-medium">
            WXR export file
          </label>
          <input
            id={fileId}
            type="file"
            accept=".xml,application/xml,text/xml"
            className="file-input w-full"
            disabled={running}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={roleId} className="text-sm font-medium">
            Role for the people it brings in
          </label>
          <select
            id={roleId}
            className="select w-full"
            value={role}
            disabled={running}
            onChange={(event) => {
              const chosen = roleSchema.parse(event.target.value)
              if (chosen !== 'super_admin') setRole(chosen)
            }}
          >
            {IMPORT_ROLES.map((each) => (
              <option key={each} value={each}>
                {roleLabels[each]}
              </option>
            ))}
          </select>
          <p className="text-xs opacity-70">
            {roleHints[role]} Exports don’t say what role anyone had, and nobody can sign in until
            you set their password in Users.
          </p>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary mt-0.5"
            checked={media}
            disabled={running}
            onChange={(event) => setMedia(event.target.checked)}
          />
          Bring in files: images, video, audio and PDFs, downloaded from the old site
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary mt-0.5"
            checked={pingbacks}
            disabled={running}
            onChange={(event) => setPingbacks(event.target.checked)}
          />
          Bring in pingbacks and trackbacks as comments
        </label>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <div>
          <button type="submit" className="btn btn-primary" disabled={running}>
            <Upload size={16} aria-hidden="true" />
            {running ? 'Importing…' : 'Import'}
          </button>
        </div>
      </form>

      {running ? <Running progress={progress} /> : null}

      {report ? <Report report={report} /> : null}
    </section>
  )
}
