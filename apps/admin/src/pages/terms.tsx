import { slugSchema } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowLeft, CornerDownRight, Pencil, Plus, Search, Tags, Trash2 } from 'lucide-react'
import { type FormEvent, useId, useMemo, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { EmptyState, Loading, PageHeader } from '../components/page'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, type Term, taxonomiesQuery, termsQuery } from '../queries'

const route = getRouteApi('/authed/taxonomies/$slug')

/** Terms in tree order, each with its depth, for an indented list and for parent choices. */
function flatten(terms: readonly Term[]): { term: Term; depth: number }[] {
  const children = new Map<string | null, Term[]>()
  for (const term of terms) {
    const siblings = children.get(term.parentId) ?? []
    siblings.push(term)
    children.set(term.parentId, siblings)
  }
  const known = new Set(terms.map((term) => term.id))
  const rows: { term: Term; depth: number }[] = []
  const visit = (parentId: string | null, depth: number) => {
    // A tree deeper than the server allows means bad data. Stopping keeps a loop from hanging the page.
    if (depth > 32) return
    for (const term of (children.get(parentId) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      rows.push({ term, depth })
      visit(term.id, depth + 1)
    }
  }
  visit(null, 0)
  // A term whose parent wasn't loaded, such as past the loading limit, still appears.
  for (const term of terms) {
    if (term.parentId !== null && !known.has(term.parentId)) rows.push({ term, depth: 0 })
  }
  return rows
}

/** A term and everything under it, which can't become its parent. */
function descendantsOf(terms: readonly Term[], id: string): Set<string> {
  const found = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const term of terms) {
      if (term.parentId && found.has(term.parentId) && !found.has(term.id)) {
        found.add(term.id)
        grew = true
      }
    }
  }
  return found
}

interface TermForm {
  name: string
  slug: string
  description: string
  parentId: string
}

function TermDialog({
  open,
  taxonomy,
  hierarchical,
  terms,
  editing,
  onClose,
}: {
  open: boolean
  taxonomy: string
  hierarchical: boolean
  terms: readonly Term[]
  editing: Term | null
  onClose: () => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const parentId = useId()
  const descriptionId = useId()
  const [form, setForm] = useState<TermForm>({ name: '', slug: '', description: '', parentId: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastOpened, setLastOpened] = useState<string | null>(null)

  const key = open ? (editing?.id ?? 'new') : null
  if (key !== lastOpened) {
    setLastOpened(key)
    setError(null)
    setForm({
      name: editing?.name ?? '',
      slug: editing?.slug ?? '',
      description: editing?.description ?? '',
      parentId: editing?.parentId ?? '',
    })
  }

  const excluded = editing ? descendantsOf(terms, editing.id) : new Set<string>()
  const parents = flatten(terms).filter(({ term }) => !excluded.has(term.id))
  const slugProblem =
    form.slug && !slugSchema.safeParse(form.slug).success
      ? 'Use letters, numbers and hyphens'
      : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const fields = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        ...(hierarchical ? { parentId: form.parentId || null } : {}),
      }
      if (editing) {
        await call(
          api.client.api.terms[':id'].$patch({
            param: { id: editing.id },
            json: { ...fields, ...(form.slug ? { slug: form.slug } : {}) },
          }),
        )
      } else {
        await call(
          api.client.api.taxonomies[':slug'].terms.$post({
            param: { slug: taxonomy },
            json: { ...fields, ...(form.slug ? { slug: form.slug } : {}) },
          }),
        )
      }
      await queryClient.invalidateQueries({ queryKey: ['terms', taxonomy] })
      onClose()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={editing ? `Edit ${editing.name}` : 'New term'}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="term-form" className="btn btn-primary" disabled={busy}>
            {editing ? 'Save' : 'Add'}
          </button>
        </>
      }
    >
      <form id="term-form" onSubmit={submit} className="flex flex-col gap-3">
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <Field
          label="Name"
          required
          maxLength={200}
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <Field
          label="Slug"
          hint={
            editing
              ? 'Changing it changes the term’s address.'
              : 'Made from the name when left empty.'
          }
          maxLength={200}
          spellCheck={false}
          error={slugProblem}
          value={form.slug}
          onChange={(event) => setForm({ ...form, slug: event.target.value.toLowerCase() })}
        />
        {hierarchical ? (
          <>
            <label htmlFor={parentId} className="text-sm font-medium">
              Parent
            </label>
            <select
              id={parentId}
              className="select w-full"
              value={form.parentId}
              onChange={(event) => setForm({ ...form, parentId: event.target.value })}
            >
              <option value="">None, top level</option>
              {parents.map(({ term, depth }) => (
                <option key={term.id} value={term.id}>
                  {`${'— '.repeat(depth)}${term.name}`}
                </option>
              ))}
            </select>
          </>
        ) : null}
        <label htmlFor={descriptionId} className="text-sm font-medium">
          Description
        </label>
        <textarea
          id={descriptionId}
          className="textarea w-full"
          rows={2}
          maxLength={5000}
          value={form.description}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
        />
      </form>
    </Dialog>
  )
}

export function TermsPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { slug } = route.useParams()
  const { data: me } = useQuery(meQuery(api))
  const { data: taxonomies } = useQuery(taxonomiesQuery(api))
  const { data: terms = [], isLoading, error } = useQuery(termsQuery(api, slug))
  const [dialog, setDialog] = useState<{ editing: Term | null } | null>(null)
  const [deleting, setDeleting] = useState<Term | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const rows = useMemo(() => flatten(terms), [terms])

  const taxonomy = taxonomies?.find((item) => item.slug === slug)
  if (!me || !taxonomies) return <Loading />
  if (!taxonomy) {
    return (
      <PageHeader
        module="taxonomies"
        title="Taxonomy not found"
        description="There’s no taxonomy at this address."
        actions={
          <Link to="/taxonomies" className="btn btn-sm">
            All taxonomies
          </Link>
        }
      />
    )
  }

  const canManage = hasCapability(me, 'taxonomy.manage')
  const visible = filter.trim()
    ? rows.filter(({ term }) => term.name.toLowerCase().includes(filter.trim().toLowerCase()))
    : rows
  const nameOf = (id: string | null) => terms.find((term) => term.id === id)?.name

  const remove = async () => {
    if (!deleting) return
    setDeleteError(null)
    try {
      await call(api.client.api.terms[':id'].$delete({ param: { id: deleting.id } }))
      await queryClient.invalidateQueries({ queryKey: ['terms', slug] })
      setDeleting(null)
    } catch (failure) {
      setDeleteError(describeError(failure))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Link
        to="/taxonomies"
        className="link link-hover -mb-3 inline-flex items-center gap-1 self-start text-sm opacity-70"
      >
        <ArrowLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />
        All taxonomies
      </Link>
      <PageHeader
        module="taxonomies"
        title={taxonomy.name}
        description={taxonomy.description || null}
        actions={
          canManage ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setDialog({ editing: null })}
            >
              <Plus size={16} aria-hidden="true" />
              Add {taxonomy.hierarchical ? 'category' : 'term'}
            </button>
          ) : null
        }
      />
      <div className="card overflow-hidden bg-base-100">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-content/8 p-2">
          <label className="sr-only" htmlFor="term-filter">
            Filter by name
          </label>
          <span className="input input-sm w-full sm:w-64">
            <Search size={14} className="shrink-0 opacity-50" aria-hidden="true" />
            <input
              id="term-filter"
              type="search"
              placeholder="Filter by name"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </span>
          <span className="px-2 text-xs opacity-60">
            {terms.length} {terms.length === 1 ? 'term' : 'terms'}
          </span>
        </div>
        {error ? (
          <div className="p-3">
            <ErrorAlert>{describeError(error)}</ErrorAlert>
          </div>
        ) : null}
        {isLoading ? (
          <Loading />
        ) : visible.length === 0 ? (
          <EmptyState icon={Tags} title={filter ? 'Nothing matches.' : 'None yet.'}>
            {filter ? null : `Add the first one to start grouping posts.`}
          </EmptyState>
        ) : (
          <ul aria-label={taxonomy.name} className="flex flex-col divide-y divide-base-content/6">
            {visible.map(({ term, depth }) => (
              <li
                key={term.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 transition-colors hover:bg-primary/4"
              >
                <span
                  className="flex min-w-0 items-center gap-2"
                  style={{ paddingInlineStart: `${Math.min(depth, 6) * 1.25}rem` }}
                >
                  {depth > 0 ? (
                    <CornerDownRight
                      size={14}
                      className="shrink-0 opacity-40 rtl:-scale-x-100"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="font-medium">{term.name}</span>
                  <span className="truncate font-mono text-xs opacity-55">{term.slug}</span>
                </span>
                {canManage ? (
                  <span className="flex gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      aria-label={`Edit ${term.name}`}
                      onClick={() => setDialog({ editing: term })}
                    >
                      <Pencil size={13} aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs text-error"
                      aria-label={`Delete ${term.name}`}
                      onClick={() => {
                        setDeleteError(null)
                        setDeleting(term)
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      Delete
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <TermDialog
        open={dialog !== null}
        taxonomy={slug}
        hierarchical={taxonomy.hierarchical}
        terms={terms}
        editing={dialog?.editing ?? null}
        onClose={() => setDialog(null)}
      />
      <Dialog
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? ''}?`}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setDeleting(null)}>
              Keep it
            </button>
            <button type="button" className="btn btn-error" onClick={remove}>
              Delete
            </button>
          </>
        }
      >
        {deleteError ? <ErrorAlert>{deleteError}</ErrorAlert> : null}
        <p>
          Posts lose it.
          {deleting && terms.some((term) => term.parentId === deleting.id)
            ? ` Whatever is under it moves up to ${nameOf(deleting.parentId) ?? 'the top level'}.`
            : ''}
        </p>
      </Dialog>
    </div>
  )
}
