import { identifierSchema } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type FormEvent, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, postTypesQuery, type Taxonomy, taxonomiesQuery } from '../queries'

interface TaxonomyForm {
  slug: string
  name: string
  description: string
  hierarchical: boolean
  postTypes: string[]
}

const blankForm = (): TaxonomyForm => ({
  slug: '',
  name: '',
  description: '',
  hierarchical: false,
  postTypes: ['post'],
})

/** Creates a taxonomy, or edits one when `editing` is given. Slugs can't change, as themes use them. */
function TaxonomyDialog({
  open,
  editing,
  onClose,
}: {
  open: boolean
  editing: Taxonomy | null
  onClose: () => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: types = [] } = useQuery(postTypesQuery(api))
  const descriptionId = useId()
  const [form, setForm] = useState<TaxonomyForm>(blankForm)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastOpened, setLastOpened] = useState<string | null>(null)

  // Fills the form each time the dialog opens, for whichever taxonomy it's for.
  const key = open ? (editing?.slug ?? 'new') : null
  if (key !== lastOpened) {
    setLastOpened(key)
    setError(null)
    setForm(
      editing
        ? {
            slug: editing.slug,
            name: editing.name,
            description: editing.description ?? '',
            hierarchical: editing.hierarchical,
            postTypes: [...editing.postTypes],
          }
        : blankForm(),
    )
  }

  const slugProblem =
    !editing && form.slug && !identifierSchema.safeParse(form.slug).success
      ? 'Use lowercase letters, numbers, hyphens or underscores, starting with a letter'
      : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (form.postTypes.length === 0) {
      setError('Choose at least one content type')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const fields = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        hierarchical: form.hierarchical,
        postTypes: form.postTypes,
      }
      if (editing) {
        await call(
          api.client.api.taxonomies[':slug'].$patch({
            param: { slug: editing.slug },
            json: fields,
          }),
        )
      } else {
        await call(api.client.api.taxonomies.$post({ json: { slug: form.slug, ...fields } }))
      }
      await queryClient.invalidateQueries({ queryKey: ['taxonomies'] })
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
      title={editing ? `Edit ${editing.name}` : 'New taxonomy'}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="taxonomy-form" className="btn btn-primary" disabled={busy}>
            {editing ? 'Save' : 'Create'}
          </button>
        </>
      }
    >
      <form id="taxonomy-form" onSubmit={submit} className="flex flex-col gap-3">
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <Field
          label="Name"
          required
          maxLength={100}
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        {editing ? null : (
          <Field
            label="Slug"
            hint="Used in addresses and by themes. It can’t be changed later."
            required
            maxLength={64}
            spellCheck={false}
            error={slugProblem}
            value={form.slug}
            onChange={(event) => setForm({ ...form, slug: event.target.value.toLowerCase() })}
          />
        )}
        <label htmlFor={descriptionId} className="text-sm font-medium">
          Description
        </label>
        <textarea
          id={descriptionId}
          className="textarea w-full"
          rows={2}
          maxLength={1000}
          value={form.description}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
        />
        <label className="label cursor-pointer justify-start gap-2 text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={form.hierarchical}
            onChange={(event) => setForm({ ...form, hierarchical: event.target.checked })}
          />
          Nested, like categories
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">Used by</legend>
          {types.map((type) => (
            <label key={type.slug} className="label cursor-pointer justify-start gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={form.postTypes.includes(type.slug)}
                onChange={(event) =>
                  setForm({
                    ...form,
                    postTypes: event.target.checked
                      ? [...form.postTypes, type.slug]
                      : form.postTypes.filter((slug) => slug !== type.slug),
                  })
                }
              />
              {type.labels.plural}
            </label>
          ))}
        </fieldset>
      </form>
    </Dialog>
  )
}

export function TaxonomiesPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(meQuery(api))
  const { data: taxonomies = [], isLoading, error } = useQuery(taxonomiesQuery(api))
  const { data: types = [] } = useQuery(postTypesQuery(api))
  const [dialog, setDialog] = useState<{ editing: Taxonomy | null } | null>(null)
  const [deleting, setDeleting] = useState<Taxonomy | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  const canManage = hasCapability(me, 'taxonomy.manage')
  if (!canManage) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Categories &amp; tags</h1>
        <p>Your role doesn’t include managing categories and tags.</p>
      </div>
    )
  }

  const typeLabel = (slug: string) =>
    types.find((type) => type.slug === slug)?.labels.plural ?? slug

  const remove = async () => {
    if (!deleting) return
    setDeleteError(null)
    try {
      await call(api.client.api.taxonomies[':slug'].$delete({ param: { slug: deleting.slug } }))
      await queryClient.invalidateQueries({ queryKey: ['taxonomies'] })
      setDeleting(null)
    } catch (failure) {
      setDeleteError(describeError(failure))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Categories &amp; tags</h1>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setDialog({ editing: null })}
        >
          New taxonomy
        </button>
      </div>
      {error ? <ErrorAlert>{describeError(error)}</ErrorAlert> : null}
      {isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : (
        <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Kind</th>
                <th scope="col">Used by</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {taxonomies.map((taxonomy) => (
                <tr key={taxonomy.slug}>
                  <td>
                    <Link
                      to="/taxonomies/$slug"
                      params={{ slug: taxonomy.slug }}
                      className="link link-hover font-medium"
                    >
                      {taxonomy.name}
                    </Link>
                    <span className="ms-2 text-xs opacity-60">{taxonomy.slug}</span>
                  </td>
                  <td>{taxonomy.hierarchical ? 'Nested' : 'Flat'}</td>
                  <td>{taxonomy.postTypes.map(typeLabel).join(', ')}</td>
                  <td className="text-end">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      aria-label={`Edit ${taxonomy.name}`}
                      onClick={() => setDialog({ editing: taxonomy })}
                    >
                      Edit
                    </button>
                    {taxonomy.protected ? (
                      <span
                        className="badge badge-ghost badge-sm"
                        title="Built in, or added by a plugin"
                      >
                        Required
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs text-error"
                        aria-label={`Delete ${taxonomy.name}`}
                        onClick={() => {
                          setDeleteError(null)
                          setDeleting(taxonomy)
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TaxonomyDialog
        open={dialog !== null}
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
              Delete permanently
            </button>
          </>
        }
      >
        {deleteError ? <ErrorAlert>{deleteError}</ErrorAlert> : null}
        <p>All of its terms are deleted too, and posts lose them. This can’t be undone.</p>
      </Dialog>
    </div>
  )
}
