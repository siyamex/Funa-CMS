import type { FormSubmissionStatus } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import {
  Download,
  Inbox,
  Mail,
  MailCheck,
  MailOpen,
  Paperclip,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { EmptyState, Loading, NoAccess, PageHeader, Section } from '../components/page'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery } from '../queries'

const route = getRouteApi('/authed/forms')

const when = (iso: string | Date) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const valueText = (value: string | string[]) => (Array.isArray(value) ? value.join(', ') : value)

/**
 * What's been sent with the site's forms: by form, newest first, with spam kept apart. Opening a new
 * one marks it read; it can be marked unread again, called spam, or deleted with its files.
 */
export function FormsPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = route.useNavigate()
  const { form, spam, submission } = route.useSearch()
  const { data: me } = useQuery(meQuery(api))
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const forms = useQuery({
    queryKey: ['forms'],
    queryFn: () => call(api.client.api.forms.$get()),
    enabled: me ? hasCapability(me, 'form.manage') : false,
  })
  const list = useQuery({
    queryKey: ['forms', 'submissions', form ?? null, spam === true],
    enabled: me ? hasCapability(me, 'form.manage') : false,
    queryFn: () =>
      call(
        api.client.api.forms.submissions.$get({
          query: {
            ...(form ? { form } : {}),
            ...(spam ? { status: 'spam' } : {}),
            limit: '50',
          },
        }),
      ),
  })
  const open = useQuery({
    queryKey: ['forms', 'submission', submission ?? ''],
    enabled: submission !== undefined,
    queryFn: () =>
      call(api.client.api.forms.submissions[':id'].$get({ param: { id: submission ?? '' } })),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['forms'] })
  const setStatus = async (id: string, status: FormSubmissionStatus) => {
    setError(null)
    try {
      await call(
        api.client.api.forms.submissions[':id'].$patch({ param: { id }, json: { status } }),
      )
      await refresh()
    } catch (failure) {
      setError(describeError(failure))
    }
  }

  // Read once it's opened.
  const opened = open.data
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per submission opened.
  useEffect(() => {
    if (opened?.status === 'new') void setStatus(opened.id, 'read')
  }, [opened?.id, opened?.status])

  if (!me) return <Loading />
  if (!hasCapability(me, 'form.manage')) {
    return (
      <NoAccess module="forms" title="Forms">
        Your role doesn’t include reading what’s sent with the site’s forms.
      </NoAccess>
    )
  }

  const choose = (search: { form?: string; spam?: boolean; submission?: string }) =>
    navigate({ search })
  const remove = async () => {
    if (!opened) return
    setError(null)
    try {
      await call(api.client.api.forms.submissions[':id'].$delete({ param: { id: opened.id } }))
      setDeleting(false)
      await choose({ ...(form ? { form } : {}), ...(spam ? { spam } : {}) })
      await refresh()
    } catch (failure) {
      setError(describeError(failure))
      setDeleting(false)
    }
  }
  const items = forms.data?.items ?? []
  const current = items.find((each) => each.formId === form)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        module="forms"
        title="Forms"
        description="Everything people send with the site’s forms, kept here to read and answer."
        actions={
          current ? (
            <a
              className="btn btn-sm"
              href={`/api/forms/${current.formId}/export`}
              download
              aria-label={`Download “${current.name}” as a spreadsheet (CSV)`}
            >
              <Download size={16} aria-hidden="true" />
              Download as CSV
            </a>
          ) : null
        }
      />
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="card grid overflow-hidden bg-base-100 lg:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1.3fr)]">
        <nav
          aria-label="Forms"
          className="flex flex-col gap-1 border-b border-base-content/8 p-2 lg:border-e lg:border-b-0"
        >
          <button
            type="button"
            className={`btn btn-sm justify-start ${!form && !spam ? 'btn-active' : 'btn-ghost'}`}
            aria-pressed={!form && !spam}
            onClick={() => void choose({})}
          >
            <Inbox size={15} aria-hidden="true" />
            Everything
          </button>
          {items.map((each) => (
            <button
              key={each.formId}
              type="button"
              className={`btn btn-sm justify-between ${form === each.formId && !spam ? 'btn-active' : 'btn-ghost'}`}
              aria-pressed={form === each.formId && !spam}
              onClick={() => void choose({ form: each.formId })}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Mail size={15} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{each.name}</span>
              </span>
              {each.unread > 0 ? (
                <span className="badge badge-sm badge-primary">
                  {each.unread}
                  <span className="sr-only"> new</span>
                </span>
              ) : null}
            </button>
          ))}
          <button
            type="button"
            className={`btn btn-sm justify-start ${spam ? 'btn-active' : 'btn-ghost'}`}
            aria-pressed={spam === true}
            onClick={() => void choose({ spam: true })}
          >
            <ShieldAlert size={15} aria-hidden="true" />
            Spam
          </button>
        </nav>

        <section
          aria-label="Sent"
          className="flex flex-col border-b border-base-content/8 lg:border-e lg:border-b-0"
        >
          {list.isLoading ? (
            <Loading />
          ) : list.error ? (
            <div className="p-3">
              <ErrorAlert>{describeError(list.error)}</ErrorAlert>
            </div>
          ) : list.data?.items.length === 0 ? (
            <EmptyState
              icon={spam ? ShieldCheck : Inbox}
              title={spam ? 'No spam.' : 'Nothing has been sent yet.'}
            >
              {spam ? null : 'Messages arrive here when someone sends a form on the site.'}
            </EmptyState>
          ) : (
            <ul className="flex flex-col divide-y divide-base-content/6">
              {list.data?.items.map((item) => {
                const preview = item.answers
                  .slice(0, 2)
                  .map((answer) => valueText(answer.value))
                  .join(' · ')
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`flex w-full flex-col items-start gap-0.5 px-4 py-3 text-start transition-colors ${submission === item.id ? 'bg-primary/8' : 'hover:bg-base-content/4'}`}
                      aria-current={submission === item.id ? 'true' : undefined}
                      onClick={() =>
                        void choose({
                          ...(form ? { form } : {}),
                          ...(spam ? { spam } : {}),
                          submission: item.id,
                        })
                      }
                    >
                      <span className="flex w-full items-center justify-between gap-2 text-xs">
                        <span className="flex min-w-0 items-center gap-1.5 opacity-70">
                          {item.status === 'new' ? (
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-full bg-primary"
                            />
                          ) : null}
                          <span className="truncate">{item.formName}</span>
                        </span>
                        <span className="shrink-0 opacity-60">{when(item.createdAt)}</span>
                      </span>
                      <span
                        className={`w-full truncate ${item.status === 'new' ? 'font-semibold' : 'opacity-85'}`}
                      >
                        {item.status === 'new' ? <span className="sr-only">New: </span> : null}
                        {preview || 'No answers'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section aria-label="Opened" className="flex min-h-64 flex-col">
          {!submission ? (
            <EmptyState icon={MailOpen} title="Choose one to read it." />
          ) : open.isLoading ? (
            <Loading />
          ) : open.error || !opened ? (
            <div className="p-3">
              <ErrorAlert>{open.error ? describeError(open.error) : 'Not found'}</ErrorAlert>
            </div>
          ) : (
            <article className="flex flex-col gap-4 p-5">
              <div>
                <h2 className="text-lg font-semibold">{opened.formName}</h2>
                <p className="text-xs opacity-60">Sent {when(opened.createdAt)}</p>
              </div>
              <dl className="flex flex-col gap-3">
                {opened.answers.map((answer) => (
                  <div key={answer.name} className="rounded-xl bg-base-200/70 px-4 py-3">
                    <dt className="text-xs font-medium opacity-60">{answer.label}</dt>
                    <dd className="whitespace-pre-wrap break-words">
                      {answer.kind === 'file'
                        ? (() => {
                            const file = opened.files.find((each) => each.field === answer.name)
                            return file ? (
                              <a
                                className="link inline-flex items-center gap-1"
                                href={`/api/forms/submissions/${opened.id}/files/${file.id}`}
                                download={file.name}
                              >
                                <Paperclip size={14} aria-hidden="true" />
                                {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
                              </a>
                            ) : (
                              valueText(answer.value)
                            )
                          })()
                        : valueText(answer.value)}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2 border-t border-base-content/8 pt-4">
                {opened.status === 'spam' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void setStatus(opened.id, 'read')}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    Not spam
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void setStatus(opened.id, opened.status === 'new' ? 'read' : 'new')
                      }
                    >
                      {opened.status === 'new' ? (
                        <MailCheck size={14} aria-hidden="true" />
                      ) : (
                        <Mail size={14} aria-hidden="true" />
                      )}
                      {opened.status === 'new' ? 'Mark as read' : 'Mark as unread'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void setStatus(opened.id, 'spam')}
                    >
                      <ShieldAlert size={14} aria-hidden="true" />
                      Spam
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-error btn-soft"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Delete
                </button>
              </div>
            </article>
          )}
        </section>
      </div>
      {forms.data ? (
        <NoticeSetting mailConfigured={forms.data.mailConfigured} email={forms.data.notify.email} />
      ) : null}
      <Dialog
        open={deleting}
        title="Delete this for good?"
        onClose={() => setDeleting(false)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setDeleting(false)}>
              Keep it
            </button>
            <button type="button" className="btn btn-error" onClick={() => void remove()}>
              Delete
            </button>
          </>
        }
      >
        <p>It goes with any files sent with it, and can’t be brought back.</p>
      </Dialog>
    </div>
  )
}

/** Where each submission is sent as an email, and whether the server can send one at all. */
function NoticeSetting({
  mailConfigured,
  email,
}: {
  mailConfigured: boolean
  email: string | null
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const inputId = useId()
  const [value, setValue] = useState(email ?? '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setSaved(false)
    setProblem(null)
    try {
      await call(
        api.client.api.settings[':key'].$put({
          param: { key: 'forms.notify' },
          json: { value: { email: value.trim() === '' ? null : value.trim() } },
        }),
      )
      await queryClient.invalidateQueries({ queryKey: ['forms'] })
      setSaved(true)
    } catch (failure) {
      setProblem(describeError(failure))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Section title="Email notices" description="An email for each message, as it arrives.">
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-2">
        <label htmlFor={inputId} className="text-sm font-medium">
          Email each one to
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={inputId}
            type="email"
            className="input min-w-0 flex-1"
            placeholder="you@example.com"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={saving}>
            Save
          </button>
          {saved ? (
            <span role="status" className="self-center text-sm text-success">
              Saved
            </span>
          ) : null}
        </div>
        {mailConfigured ? (
          <p className="text-xs opacity-70">
            Leave it empty for no emails. Everything sent is kept here either way.
          </p>
        ) : (
          <div className="alert alert-warning alert-soft text-sm">
            <span>
              The server isn’t set up to send email, so no notices go out. Set MAIL_PROVIDER,
              MAIL_API_KEY and MAIL_FROM on the server to send them. Everything sent is kept here
              either way.
            </span>
          </div>
        )}
        {problem ? <ErrorAlert>{problem}</ErrorAlert> : null}
      </form>
    </Section>
  )
}
