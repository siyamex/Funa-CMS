import { slugSchema } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useId, useMemo, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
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
  if (!me || !taxonomies)
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!taxonomy) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Taxonomy not found</h1>
        <Link to="/taxonomies" className="link">
          All taxonomies
        </Link>
      </div>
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
    <div className="flex flex-col gap-4">
      <Link to="/taxonomies" className="link text-sm">
        ← All taxonomies
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{taxonomy.name}</h1>
        {canManage ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setDialog({ editing: null })}
          >
            Add {taxonomy.hierarchical ? 'category' : 'term'}
          </button>
        ) : null}
      </div>
      {taxonomy.description ? <p className="opacity-70">{taxonomy.description}</p> : null}
      <label className="sr-only" htmlFor="term-filter">
        Filter by name
      </label>
      <input
        id="term-filter"
        type="search"
        className="input input-sm self-start"
        placeholder="Filter by name"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {error ? <ErrorAlert>{describeError(error)}</ErrorAlert> : null}
      {isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : visible.length === 0 ? (
        <p className="py-6 text-center opacity-70">{filter ? 'Nothing matches.' : 'None yet.'}</p>
      ) : (
        <ul
          aria-label={taxonomy.name}
          className="flex flex-col divide-y divide-base-300 rounded-box bg-base-100 shadow-sm"
        >
          {visible.map(({ term, depth }) => (
            <li key={term.id} className="flex items-center justify-between gap-2 px-4 py-2">
              <span style={{ paddingInlineStart: `${depth * 1.5}rem` }}>
                {term.name}
                <span className="ms-2 text-xs opacity-60">{term.slug}</span>
              </span>
              {canManage ? (
                <span className="flex gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-label={`Edit ${term.name}`}
                    onClick={() => setDialog({ editing: term })}
                  >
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
                    Delete
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}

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
