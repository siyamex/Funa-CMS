import { MAX_TERMS_PER_POST } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useMemo, useState } from 'react'
import { type AdminApi, call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Panel } from '../components/ui'
import { useAdmin } from '../context'
import { type Taxonomy, type Term, taxonomiesQuery, termsQuery } from '../queries'

type TermOption = Pick<Term, 'id' | 'name' | 'slug' | 'parentId'>

function TermTree({
  terms,
  parentId,
  selected,
  disabled,
  onToggle,
  depth = 0,
}: {
  terms: TermOption[]
  parentId: string | null
  selected: ReadonlySet<string>
  disabled: boolean
  onToggle: (id: string) => void
  depth?: number
}) {
  const level = terms.filter((term) => term.parentId === parentId)
  // A tree deeper than the server allows means bad data. Stopping keeps a loop from hanging the page.
  if (level.length === 0 || depth > 32) return null
  return (
    <ul className={depth > 0 ? 'ms-5' : ''}>
      {level.map((term) => (
        <li key={term.id}>
          <label className="label cursor-pointer justify-start gap-2 py-0.5 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={selected.has(term.id)}
              disabled={disabled}
              onChange={() => onToggle(term.id)}
            />
            {term.name}
          </label>
          <TermTree
            terms={terms}
            parentId={term.id}
            selected={selected}
            disabled={disabled}
            onToggle={onToggle}
            depth={depth + 1}
          />
        </li>
      ))}
    </ul>
  )
}

function TagInput({
  taxonomy,
  terms,
  selected,
  disabled,
  onAdd,
  onRemove,
}: {
  taxonomy: Taxonomy
  terms: TermOption[]
  selected: string[]
  disabled: boolean
  onAdd: (name: string) => Promise<void>
  onRemove: (id: string) => void
}) {
  const [text, setText] = useState('')
  const listId = useId()
  const inputId = useId()
  const byId = new Map(terms.map((term) => [term.id, term]))
  const chosen = selected.map((id) => byId.get(id)).filter((term): term is TermOption => !!term)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const name = text.trim()
    if (!name) return
    await onAdd(name)
    setText('')
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1" aria-live="polite">
        {chosen.map((term) => (
          <span key={term.id} className="badge badge-outline gap-1">
            {term.name}
            <button
              type="button"
              className="cursor-pointer"
              aria-label={`Remove ${term.name}`}
              disabled={disabled}
              onClick={() => onRemove(term.id)}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <label className="sr-only" htmlFor={inputId}>
        Add to {taxonomy.name}
      </label>
      <div className="join w-full">
        <input
          id={inputId}
          className="input input-sm join-item min-w-0 flex-1"
          list={listId}
          placeholder={`Add ${taxonomy.name.toLowerCase()}`}
          value={text}
          disabled={disabled}
          maxLength={200}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn btn-sm join-item" disabled={disabled || !text.trim()}>
          Add
        </button>
      </div>
      <datalist id={listId}>
        {terms
          .filter((term) => !selected.includes(term.id))
          .map((term) => (
            <option key={term.id} value={term.name} />
          ))}
      </datalist>
    </form>
  )
}

interface TermsPanelProps {
  postId: string | null
  postType: string
  canAssign: boolean
  /** Creates the post first if it hasn't been saved, returning its id. */
  ensureSaved: () => Promise<string | null>
}

/**
 * Every taxonomy this post type uses. The API replaces a post's terms in one go, so this keeps all of
 * them together and sends the full list on every change.
 */
export function TermsPanels({ postId, postType, canAssign, ensureSaved }: TermsPanelProps) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: taxonomies = [] } = useQuery(taxonomiesQuery(api))
  const relevant = useMemo(
    () =>
      taxonomies.filter((taxonomy) => (taxonomy.postTypes as readonly string[]).includes(postType)),
    [taxonomies, postType],
  )
  const [selected, setSelected] = useState<string[]>([])
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!postId || loadedFor === postId) return
    let cancelled = false
    call(api.client.api.posts[':id'].terms.$get({ param: { id: postId } }))
      .then((result) => {
        if (cancelled) return
        setSelected(result.items.map((term) => term.id))
        setLoadedFor(postId)
      })
      .catch((failure) => !cancelled && setError(describeError(failure)))
    return () => {
      cancelled = true
    }
  }, [api, postId, loadedFor])

  const commit = async (next: string[]) => {
    if (next.length > MAX_TERMS_PER_POST) {
      setError(`A post can have at most ${MAX_TERMS_PER_POST} terms`)
      return
    }
    setBusy(true)
    setError(null)
    const previous = selected
    setSelected(next)
    try {
      const id = postId ?? (await ensureSaved())
      if (!id) throw new Error('The post could not be saved')
      const result = await call(
        api.client.api.posts[':id'].terms.$put({ param: { id }, json: { termIds: next } }),
      )
      setSelected(result.items.map((term) => term.id))
      setLoadedFor(id)
    } catch (failure) {
      setSelected(previous)
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {relevant.map((taxonomy) => (
        <TaxonomyPanel
          key={taxonomy.slug}
          api={api}
          taxonomy={taxonomy}
          selected={selected}
          disabled={!canAssign || busy}
          onChange={commit}
          onCreated={() => queryClient.invalidateQueries({ queryKey: ['terms', taxonomy.slug] })}
          error={error}
        />
      ))}
    </>
  )
}

function TaxonomyPanel({
  api,
  taxonomy,
  selected,
  disabled,
  onChange,
  onCreated,
  error,
}: {
  api: AdminApi
  taxonomy: Taxonomy
  selected: string[]
  disabled: boolean
  onChange: (next: string[]) => Promise<void>
  onCreated: () => void
  error: string | null
}) {
  const { data: terms = [], isLoading } = useQuery(termsQuery(api, taxonomy.slug))
  const [createError, setCreateError] = useState<string | null>(null)
  const ownIds = new Set(terms.map((term) => term.id))
  const mine = selected.filter((id) => ownIds.has(id))
  const others = selected.filter((id) => !ownIds.has(id))

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id])

  const addByName = async (name: string) => {
    setCreateError(null)
    const existing = terms.find((term) => term.name.toLowerCase() === name.toLowerCase())
    if (existing) {
      if (!selected.includes(existing.id)) await onChange([...selected, existing.id])
      return
    }
    try {
      const created = await call(
        api.client.api.taxonomies[':slug'].terms.$post({
          param: { slug: taxonomy.slug },
          json: { name },
        }),
      )
      onCreated()
      await onChange([...selected, created.id])
    } catch (failure) {
      setCreateError(describeError(failure))
    }
  }

  return (
    <Panel title={taxonomy.name}>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {createError ? <ErrorAlert>{createError}</ErrorAlert> : null}
      {isLoading ? (
        <span className="loading loading-dots loading-sm" role="progressbar" aria-label="Loading" />
      ) : taxonomy.hierarchical ? (
        terms.length === 0 ? (
          <p className="text-sm opacity-70">No {taxonomy.name.toLowerCase()} yet.</p>
        ) : (
          <div className="max-h-64 overflow-y-auto">
            <TermTree
              terms={terms}
              parentId={null}
              selected={new Set(mine)}
              disabled={disabled}
              onToggle={toggle}
            />
          </div>
        )
      ) : (
        <TagInput
          taxonomy={taxonomy}
          terms={terms}
          selected={mine}
          disabled={disabled}
          onAdd={addByName}
          onRemove={(id) => onChange([...others, ...mine.filter((item) => item !== id)])}
        />
      )}
    </Panel>
  )
}
