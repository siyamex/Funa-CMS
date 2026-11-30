import type { InferResponseType } from '@funa-cms/server/rpc'
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  type Role,
  roleSchema,
  roles,
} from '@funa-cms/shared'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Search, UserPlus, Users } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { type AdminApi, ApiRequestError, call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { EmptyState, Loading, NoAccess, PageHeader, TableCard, Toolbar } from '../components/page'
import { Dialog, formatDate } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, publicSettingsQuery, roleLabels } from '../queries'

type UserRow = InferResponseType<AdminApi['client']['api']['users'][':id']['$get'], 200>

const roleDescriptions: Record<Role, string> = {
  super_admin: 'Everything, including settings, plugins and other people’s accounts',
  editor: 'Publishes and manages everyone’s posts, media, comments and categories',
  author: 'Writes, publishes and manages their own posts and uploads',
  contributor: 'Writes their own posts and submits them for review',
  subscriber: 'Can sign in and comment, but has no access to the admin',
}

const PAGE_SIZE = 25

/** Each role's badge: the more someone can do, the stronger its colour. */
const roleBadges: Record<Role, string> = {
  super_admin: 'badge-primary',
  editor: 'badge-secondary',
  author: 'badge-info',
  contributor: 'badge-success',
  subscriber: 'badge-ghost',
}

/** Up to two initials from someone's name, or the first letter of their email. */
const initialsOf = (name: string, email: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters =
    words.length > 1
      ? `${[...(words[0] ?? '')][0] ?? ''}${[...(words[words.length - 1] ?? '')][0] ?? ''}`
      : ([...(words[0] ?? email)][0] ?? '?')
  return letters.toUpperCase()
}

function RoleSelect({
  value,
  onChange,
  id,
}: {
  value: Role
  onChange: (role: Role) => void
  id: string
}) {
  return (
    <>
      <select
        id={id}
        className="select w-full"
        value={value}
        onChange={(event) => onChange(roleSchema.parse(event.target.value))}
      >
        {roles.map((role) => (
          <option key={role} value={role}>
            {roleLabels[role]}
          </option>
        ))}
      </select>
      <p className="text-xs opacity-70">{roleDescriptions[value]}</p>
    </>
  )
}

function NewUserDialog({
  open,
  onClose,
  onInvited,
}: {
  open: boolean
  onClose: () => void
  /** Told who was emailed an invitation, to say so once the dialog closes. */
  onInvited: (email: string) => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const roleId = useId()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const canEmail = settings?.accounts.email ?? false
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'author' as Role })
  // With email, people choose their own password; an admin never needs to know it.
  const [invite, setInvite] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inviting = canEmail && invite

  const close = () => {
    setForm({ name: '', email: '', password: '', role: 'author' })
    setInvite(true)
    setError(null)
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!inviting && form.password.length < MIN_PASSWORD_LENGTH) {
      setError(`The password needs at least ${MIN_PASSWORD_LENGTH} characters`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { password, ...rest } = form
      await call(
        api.client.api.users.$post({
          json: { ...rest, name: form.name.trim(), ...(inviting ? {} : { password }) },
        }),
      )
      await queryClient.invalidateQueries({ queryKey: ['users'] })
      if (inviting) onInvited(form.email.trim())
      close()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      title="Add a user"
      onClose={close}
      actions={
        <>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="new-user" className="btn btn-primary" disabled={busy}>
            {inviting ? 'Add and invite' : 'Add user'}
          </button>
        </>
      }
    >
      <form id="new-user" onSubmit={submit} className="flex flex-col gap-3">
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        <Field
          label="Name"
          required
          maxLength={100}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <Field
          label="Email"
          type="email"
          required
          maxLength={254}
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        {canEmail ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm mt-0.5"
              checked={invite}
              onChange={(event) => setInvite(event.target.checked)}
            />
            <span>
              Email them an invitation to choose their own password
              <span className="block text-xs opacity-70">
                The link works once, for 24 hours. Untick to set a password for them yourself.
              </span>
            </span>
          </label>
        ) : null}
        {inviting ? null : (
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            hint={`At least ${MIN_PASSWORD_LENGTH} characters. Share it with them privately.`}
            required
            maxLength={MAX_PASSWORD_LENGTH}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        )}
        <label htmlFor={roleId} className="text-sm font-medium">
          Role
        </label>
        <RoleSelect id={roleId} value={form.role} onChange={(role) => setForm({ ...form, role })} />
      </form>
    </Dialog>
  )
}

/** Picks who gets a departing user's posts. Only active people who can write are offered. */
function HeirPicker({ excludeId, onPick }: { excludeId: string; onPick: (user: UserRow) => void }) {
  const { api } = useAdmin()
  const searchId = useId()
  const [search, setSearch] = useState('')
  const { data } = useQuery({
    queryKey: ['heirs', search.trim()],
    queryFn: () =>
      call(
        api.client.api.users.$get({
          query: { limit: '20', ...(search.trim() ? { search: search.trim() } : {}) },
        }),
      ),
  })
  const writers = (data?.items ?? []).filter(
    (user) => user.id !== excludeId && !user.banned && user.role !== 'subscriber',
  )
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={searchId} className="text-sm font-medium">
        Give their posts to
      </label>
      <input
        id={searchId}
        type="search"
        className="input input-sm w-full"
        placeholder="Search by name or email"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ul className="menu menu-sm max-h-48 w-full overflow-y-auto p-0">
        {writers.map((user) => (
          <li key={user.id}>
            <button type="button" onClick={() => onPick(user)}>
              {user.name} <span className="opacity-60">{user.email}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function EditUserDialog({
  user,
  meId,
  onClose,
}: {
  user: UserRow | null
  meId: string
  onClose: () => void
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const roleId = useId()
  const reasonId = useId()
  const [form, setForm] = useState({
    name: '',
    role: 'author' as Role,
    banned: false,
    banReason: '',
  })
  const [password, setPassword] = useState('')
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const canEmail = settings?.accounts.email ?? false
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<{ posts: number | null } | null>(null)
  const [lastOpened, setLastOpened] = useState<string | null>(null)

  if ((user?.id ?? null) !== lastOpened) {
    setLastOpened(user?.id ?? null)
    setError(null)
    setNotice(null)
    setPassword('')
    setDeleting(null)
    if (user) {
      setForm({
        name: user.name,
        role: roleSchema.safeParse(user.role).success ? (user.role as Role) : 'subscriber',
        banned: user.banned,
        banReason: user.banReason ?? '',
      })
    }
  }
  if (!user) return null
  const isSelf = user.id === meId

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] })

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await call(
        api.client.api.users[':id'].$patch({
          param: { id: user.id },
          json: {
            name: form.name.trim(),
            role: form.role,
            banned: form.banned,
            banReason: form.banned ? form.banReason.trim() || null : null,
          },
        }),
      )
      await refresh()
      setNotice('Saved.')
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  const resetPassword = async () => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`The password needs at least ${MIN_PASSWORD_LENGTH} characters`)
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await call(
        api.client.api.users[':id'].password.$post({ param: { id: user.id }, json: { password } }),
      )
      setPassword('')
      setNotice('Password changed. They’ve been signed out everywhere.')
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  const emailLink = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await call(api.client.api.users[':id']['password-link'].$post({ param: { id: user.id } }))
      setNotice(`Emailed ${user.email} a link to choose a password. It works once, for 24 hours.`)
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (reassignTo?: string) => {
    setBusy(true)
    setError(null)
    try {
      await call(
        api.client.api.users[':id'].$delete({
          param: { id: user.id },
          query: reassignTo ? { reassignTo } : {},
        }),
      )
      await refresh()
      onClose()
    } catch (failure) {
      // Their posts need a new author first. The server says how many there are.
      if (failure instanceof ApiRequestError && failure.code === 'user_owns_posts') {
        const posts = (failure.details as { posts?: number } | undefined)?.posts ?? null
        setDeleting({ posts })
      } else {
        setError(describeError(failure))
        setDeleting(null)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      title={user.name || user.email}
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {notice ? (
          <p role="status" className="text-sm text-success">
            {notice}
          </p>
        ) : null}
        <form onSubmit={save} className="flex flex-col gap-3">
          <p className="text-sm opacity-70">{user.email}</p>
          <Field
            label="Name"
            required
            maxLength={100}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <label htmlFor={roleId} className="text-sm font-medium">
            Role
          </label>
          <RoleSelect
            id={roleId}
            value={form.role}
            onChange={(role) => setForm({ ...form, role })}
          />
          <label className="label cursor-pointer justify-start gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={form.banned}
              disabled={isSelf}
              onChange={(event) => setForm({ ...form, banned: event.target.checked })}
            />
            Banned: can’t sign in, and is signed out everywhere
          </label>
          {form.banned ? (
            <>
              <label htmlFor={reasonId} className="text-sm font-medium">
                Reason, for other administrators
              </label>
              <input
                id={reasonId}
                className="input input-sm w-full"
                maxLength={500}
                value={form.banReason}
                onChange={(event) => setForm({ ...form, banReason: event.target.value })}
              />
            </>
          ) : null}
          <button type="submit" className="btn btn-primary btn-sm self-start" disabled={busy}>
            Save changes
          </button>
        </form>

        {canEmail && !user.banned ? (
          <div className="flex flex-col gap-2 border-t border-base-300 pt-3">
            <p className="text-sm">
              Email them a link to choose a password: an invitation if they’ve never had one, such
              as someone brought in by an import, or a reset if they’ve forgotten it.
            </p>
            <button
              type="button"
              className="btn btn-sm self-start"
              disabled={busy}
              onClick={emailLink}
            >
              Email a password link
            </button>
          </div>
        ) : null}

        <div className="flex flex-col gap-2 border-t border-base-300 pt-3">
          <Field
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="For someone who’s forgotten theirs. They’ll be signed out everywhere."
            maxLength={MAX_PASSWORD_LENGTH}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm self-start"
            disabled={busy || !password}
            onClick={resetPassword}
          >
            Set password
          </button>
        </div>

        {isSelf ? null : (
          <div className="flex flex-col gap-2 border-t border-base-300 pt-3">
            {deleting === null ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm self-start text-error"
                onClick={() => setDeleting({ posts: 0 })}
              >
                Delete user
              </button>
            ) : deleting.posts ? (
              <>
                <p role="alert" className="text-sm">
                  {user.name} has {deleting.posts} {deleting.posts === 1 ? 'post' : 'posts'}. Choose
                  who gets
                  {deleting.posts === 1 ? ' it' : ' them'} before deleting the account.
                </p>
                <HeirPicker excludeId={user.id} onPick={(heir) => remove(heir.id)} />
                <button
                  type="button"
                  className="btn btn-sm self-start"
                  onClick={() => setDeleting(null)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <div role="alert" className="alert alert-warning flex flex-col items-start gap-2">
                <span>Delete {user.name}’s account for good? Their comments keep their name.</span>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-sm" onClick={() => setDeleting(null)}>
                    Keep it
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-error"
                    disabled={busy}
                    onClick={() => remove()}
                  >
                    Delete permanently
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function UsersPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const [role, setRole] = useState<Role | ''>('')
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [invited, setInvited] = useState<string | null>(null)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const filterId = useId()

  const list = useInfiniteQuery({
    queryKey: ['users', role, search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(
        api.client.api.users.$get({
          query: {
            limit: String(PAGE_SIZE),
            ...(role ? { role } : {}),
            ...(search ? { search } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!me && hasCapability(me, 'user.read'),
  })

  if (!me) return <Loading />
  if (!hasCapability(me, 'user.read')) {
    return (
      <NoAccess module="users" title="Users">
        Your role doesn’t include seeing other people’s accounts.
      </NoAccess>
    )
  }
  const canManage = hasCapability(me, 'user.manage')
  const items = list.data?.pages.flatMap((page) => page.items) ?? []

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        module="users"
        title="Users"
        description="Everyone with an account, and what their role lets them do."
        actions={
          canManage ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setAdding(true)}
            >
              <UserPlus size={16} aria-hidden="true" />
              Add user
            </button>
          ) : null
        }
      />
      {invited ? (
        <p role="status" className="alert alert-success alert-soft text-sm">
          Invited {invited}: they’ve been emailed a link to choose a password.
        </p>
      ) : null}
      <Toolbar>
        <search>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              setSearch(text.trim())
            }}
          >
            <label htmlFor={filterId} className="sr-only">
              Role
            </label>
            <select
              id={filterId}
              className="select select-sm w-auto"
              value={role}
              onChange={(event) =>
                setRole(event.target.value === '' ? '' : roleSchema.parse(event.target.value))
              }
            >
              <option value="">All roles</option>
              {roles.map((value) => (
                <option key={value} value={value}>
                  {roleLabels[value]}
                </option>
              ))}
            </select>
            <label htmlFor="user-search" className="sr-only">
              Search users
            </label>
            <span className="input input-sm w-44 sm:w-56">
              <Search size={14} className="shrink-0 opacity-50" aria-hidden="true" />
              <input
                id="user-search"
                type="search"
                placeholder="Name or email"
                maxLength={100}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </span>
            <button type="submit" className="btn btn-sm">
              Search
            </button>
          </form>
        </search>
      </Toolbar>
      {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
      <TableCard>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Joined</th>
              {canManage ? (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {items.map((user) => (
              <tr key={user.id}>
                <td>
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary/20 to-secondary/20 text-xs font-semibold text-primary"
                    >
                      {initialsOf(user.name, user.email)}
                    </span>
                    <span className="font-medium">
                      {user.name}
                      {user.id === me.id ? (
                        <span className="ms-2 text-xs font-normal opacity-60">(you)</span>
                      ) : null}
                      {user.banned ? (
                        <span className="badge badge-error badge-sm ms-2">Banned</span>
                      ) : null}
                    </span>
                  </div>
                </td>
                <td className="opacity-80">{user.email}</td>
                <td>
                  {roleSchema.safeParse(user.role).success ? (
                    <span className={`badge badge-soft badge-sm ${roleBadges[user.role as Role]}`}>
                      {roleLabels[user.role as Role]}
                    </span>
                  ) : (
                    user.role
                  )}
                </td>
                <td className="whitespace-nowrap text-sm opacity-70">
                  {formatDate(user.createdAt)}
                </td>
                {canManage ? (
                  <td className="text-end">
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Edit ${user.name}`}
                      onClick={() => setEditing(user)}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      Edit
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
            {!list.isLoading && items.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 5 : 4}>
                  <EmptyState icon={Users} title="Nobody matches.">
                    Try another role or search.
                  </EmptyState>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </TableCard>
      {list.isLoading ? <Loading /> : null}
      {list.hasNextPage ? (
        <button
          type="button"
          className="btn btn-sm self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Load more
        </button>
      ) : null}
      <NewUserDialog open={adding} onClose={() => setAdding(false)} onInvited={setInvited} />
      <EditUserDialog user={editing} meId={me.id} onClose={() => setEditing(null)} />
    </div>
  )
}
