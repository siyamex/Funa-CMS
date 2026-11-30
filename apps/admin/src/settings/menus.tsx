import { identifierSchema, isSafeUrl, type NavItem, newId } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowUp,
  FileText,
  IndentDecrease,
  IndentIncrease,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { call } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { Loading } from '../components/page'
import { useAdmin } from '../context'
import { themesQuery } from '../queries'
import { useSetting } from './use-setting'

/** The server allows eight levels: depths 0 to 7. */
const MAX_DEPTH = 7

type FlatItem = Omit<NavItem, 'children'>
export interface Row {
  item: FlatItem
  depth: number
}

/** A menu as a list of rows with depths, which is far easier to move things around in. */
export function toRows(items: readonly NavItem[], depth = 0): Row[] {
  return items.flatMap(({ children, ...item }) => [{ item, depth }, ...toRows(children, depth + 1)])
}

/** Back to the nested shape the setting stores. */
export function toTree(rows: readonly Row[]): NavItem[] {
  const root: NavItem[] = []
  const stack: { depth: number; children: NavItem[] }[] = [{ depth: -1, children: root }]
  for (const { item, depth } of rows) {
    while ((stack.at(-1)?.depth ?? -1) >= depth) stack.pop()
    const node: NavItem = { ...item, children: [] }
    stack.at(-1)?.children.push(node)
    stack.push({ depth, children: node.children })
  }
  return root
}

/** Each row can be at most one level deeper than the row above it, and the first is at the top. */
export function normalize(rows: readonly Row[]): Row[] {
  let previous = -1
  return rows.map((row) => {
    const depth = Math.max(0, Math.min(row.depth, previous + 1, MAX_DEPTH))
    previous = depth
    return { ...row, depth }
  })
}

/** Where the block starting at `index` (a row and everything under it) ends. */
export function blockEnd(rows: readonly Row[], index: number): number {
  const depth = rows[index]?.depth ?? 0
  let end = index + 1
  while (end < rows.length && (rows[end]?.depth ?? 0) > depth) end += 1
  return end
}

function previousSibling(rows: readonly Row[], index: number): number | null {
  const depth = rows[index]?.depth ?? 0
  for (let at = index - 1; at >= 0; at -= 1) {
    const other = rows[at]?.depth ?? 0
    if (other === depth) return at
    if (other < depth) return null
  }
  return null
}

export function moveUp(rows: readonly Row[], index: number): Row[] {
  const before = previousSibling(rows, index)
  if (before === null) return [...rows]
  const end = blockEnd(rows, index)
  return [
    ...rows.slice(0, before),
    ...rows.slice(index, end),
    ...rows.slice(before, index),
    ...rows.slice(end),
  ]
}

export function moveDown(rows: readonly Row[], index: number): Row[] {
  const end = blockEnd(rows, index)
  if (end >= rows.length || rows[end]?.depth !== rows[index]?.depth) return [...rows]
  const nextEnd = blockEnd(rows, end)
  return [
    ...rows.slice(0, index),
    ...rows.slice(end, nextEnd),
    ...rows.slice(index, end),
    ...rows.slice(nextEnd),
  ]
}

/** Shifts a row and everything under it one level, keeping the menu valid. */
export function shift(rows: readonly Row[], index: number, by: 1 | -1): Row[] {
  const end = blockEnd(rows, index)
  const block = rows.slice(index, end)
  if (by === 1) {
    const above = rows[index - 1]
    const row = rows[index]
    if (!above || !row || row.depth > above.depth) return [...rows]
    if (Math.max(...block.map((item) => item.depth)) + 1 > MAX_DEPTH) return [...rows]
  } else if ((rows[index]?.depth ?? 0) === 0) {
    return [...rows]
  }
  return normalize([
    ...rows.slice(0, index),
    ...block.map((row) => ({ ...row, depth: row.depth + by })),
    ...rows.slice(end),
  ])
}

export const removeBlock = (rows: readonly Row[], index: number): Row[] =>
  normalize([...rows.slice(0, index), ...rows.slice(blockEnd(rows, index))])

function AddLink({ onAdd }: { onAdd: (item: FlatItem) => void }) {
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!label.trim() || !url.trim()) return
    if (!isSafeUrl(url.trim())) {
      setError('Links can only be web addresses, email (mailto:) or phone (tel:) links')
      return
    }
    setError(null)
    onAdd({
      id: newId(),
      label: label.trim(),
      target: { kind: 'url', url: url.trim() },
      openInNewTab: false,
    })
    setLabel('')
    setUrl('')
  }
  return (
    <form onSubmit={submit} className="card flex flex-col gap-3 bg-base-100 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Link2 size={15} className="opacity-60" aria-hidden="true" />
        Add a link
      </h3>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <Field
        label="Link text"
        maxLength={200}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Field
        label="Address"
        placeholder="https://"
        maxLength={2048}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button
        type="submit"
        className="btn btn-sm self-start"
        disabled={!label.trim() || !url.trim()}
      >
        Add link
      </button>
    </form>
  )
}

function AddContent({ onAdd }: { onAdd: (item: FlatItem) => void }) {
  const { api } = useAdmin()
  const searchId = useId()
  const [type, setType] = useState('page')
  const [search, setSearch] = useState('')
  const { data = [] } = useQuery({
    queryKey: ['menu-content', type, search.trim()],
    queryFn: async () =>
      (
        await call(
          api.client.api.posts.$get({
            query: {
              type,
              status: 'published',
              limit: '20',
              ...(search.trim() ? { search: search.trim() } : {}),
            },
          }),
        )
      ).items,
  })
  return (
    <div className="card flex flex-col gap-3 bg-base-100 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <FileText size={15} className="opacity-60" aria-hidden="true" />
        Add a page or post
      </h3>
      <div className="join">
        {['page', 'post'].map((value) => (
          <button
            key={value}
            type="button"
            className={`btn btn-sm join-item ${type === value ? 'btn-active' : ''}`}
            aria-pressed={type === value}
            onClick={() => setType(value)}
          >
            {value === 'page' ? 'Pages' : 'Posts'}
          </button>
        ))}
      </div>
      <label htmlFor={searchId} className="sr-only">
        Search published {type === 'page' ? 'pages' : 'posts'}
      </label>
      <input
        id={searchId}
        type="search"
        className="input input-sm w-full"
        placeholder="Search by title"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <ul className="menu menu-sm max-h-48 w-full overflow-y-auto p-0">
        {data.map((post) => (
          <li key={post.id}>
            <button
              type="button"
              onClick={() =>
                onAdd({
                  id: newId(),
                  label: post.title || '(no title)',
                  target: { kind: 'post', postId: post.id },
                  openInNewTab: false,
                })
              }
            >
              {post.title || '(no title)'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function MenuSettings() {
  const setting = useSetting('nav.menus')
  if (setting.data === undefined) return <Loading />
  return <MenuEditor initial={setting.data} setting={setting} />
}

function MenuEditor({
  initial,
  setting,
}: {
  initial: Record<string, NavItem[]>
  setting: ReturnType<typeof useSetting<'nav.menus'>>
}) {
  const menuId = useId()
  const { api } = useAdmin()
  const [menus, setMenus] = useState(initial)
  // The active theme's menu locations, with their labels, offered even before they have items.
  const active = useSetting('theme.active')
  const themes = useQuery(themesQuery(api))
  const locations =
    themes.data?.find((theme) => theme.slug === active.data?.slug)?.menus ??
    ({} as Record<string, string>)
  const names = [...new Set([...Object.keys(menus), ...Object.keys(locations)])].sort()
  const [current, setCurrent] = useState(names[0] ?? 'primary')
  const [newName, setNewName] = useState('')
  const rows = toRows(menus[current] ?? [])

  const setRows = (next: Row[]) => setMenus({ ...menus, [current]: toTree(normalize(next)) })
  const updateItem = (index: number, changes: Partial<FlatItem>) =>
    setRows(
      rows.map((row, at) => (at === index ? { ...row, item: { ...row.item, ...changes } } : row)),
    )

  const addMenu = (event: FormEvent) => {
    event.preventDefault()
    const name = newName.trim().toLowerCase()
    if (!identifierSchema.safeParse(name).success || menus[name]) return
    setMenus({ ...menus, [name]: [] })
    setCurrent(name)
    setNewName('')
  }

  const removeMenu = () => {
    const { [current]: _removed, ...rest } = menus
    setMenus(rest)
    setCurrent(Object.keys(rest).sort()[0] ?? 'primary')
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="card flex-row flex-wrap items-end gap-3 bg-base-100 p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor={menuId} className="text-sm font-medium">
            Menu
          </label>
          <select
            id={menuId}
            className="select select-sm"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          >
            {(names.includes(current) ? names : [current, ...names]).map((name) => (
              <option key={name} value={name}>
                {locations[name] ? `${locations[name]} (${name})` : name}
              </option>
            ))}
          </select>
        </div>
        <form onSubmit={addMenu} className="flex items-end gap-2">
          <Field
            label="New menu"
            placeholder="footer"
            maxLength={64}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm"
            disabled={!identifierSchema.safeParse(newName.trim().toLowerCase()).success}
          >
            <Plus size={14} aria-hidden="true" />
            Create
          </button>
        </form>
        {names.length > 1 ? (
          <button type="button" className="btn btn-ghost btn-sm text-error" onClick={removeMenu}>
            <Trash2 size={14} aria-hidden="true" />
            Delete this menu
          </button>
        ) : null}
        <p className="basis-full text-xs opacity-60">The theme decides where each menu appears.</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ol aria-label={`Items in ${current}`} className="flex flex-col gap-2">
          {rows.length === 0 ? (
            <li className="card border-dashed bg-base-100/60 p-6 text-center text-sm opacity-70">
              This menu is empty.
            </li>
          ) : null}
          {rows.map((row, index) => (
            <li
              key={row.item.id}
              className="card bg-base-100"
              style={{ marginInlineStart: `${Math.min(row.depth, 4) * 1.25}rem` }}
            >
              <div className="card-body flex-row flex-wrap items-center gap-2 p-3">
                <label className="sr-only" htmlFor={`label-${row.item.id}`}>
                  Link text, item {index + 1}
                </label>
                <input
                  id={`label-${row.item.id}`}
                  className="input input-sm min-w-0 flex-1"
                  maxLength={200}
                  value={row.item.label}
                  onChange={(e) => updateItem(index, { label: e.target.value })}
                />
                {row.item.target.kind === 'url' ? (
                  <>
                    <label className="sr-only" htmlFor={`url-${row.item.id}`}>
                      Address for {row.item.label}
                    </label>
                    <input
                      id={`url-${row.item.id}`}
                      className="input input-sm min-w-0 flex-1"
                      maxLength={2048}
                      value={row.item.target.url}
                      onChange={(e) =>
                        updateItem(index, { target: { kind: 'url', url: e.target.value } })
                      }
                    />
                  </>
                ) : (
                  <span className="badge badge-soft badge-primary badge-sm">Page or post</span>
                )}
                <label className="label cursor-pointer gap-1 text-xs">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs"
                    checked={row.item.openInNewTab}
                    onChange={(e) => updateItem(index, { openInNewTab: e.target.checked })}
                  />
                  New tab
                </label>
                <div className="flex gap-0.5">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-square"
                    aria-label={`Move ${row.item.label} up`}
                    title="Move up"
                    onClick={() => setRows(moveUp(rows, index))}
                  >
                    <ArrowUp size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-square"
                    aria-label={`Move ${row.item.label} down`}
                    title="Move down"
                    onClick={() => setRows(moveDown(rows, index))}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-square"
                    aria-label={`Move ${row.item.label} out`}
                    title="Move out a level"
                    onClick={() => setRows(shift(rows, index, -1))}
                  >
                    <IndentDecrease size={14} aria-hidden="true" className="rtl:-scale-x-100" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-square"
                    aria-label={`Move ${row.item.label} in`}
                    title="Move in a level"
                    onClick={() => setRows(shift(rows, index, 1))}
                  >
                    <IndentIncrease size={14} aria-hidden="true" className="rtl:-scale-x-100" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-square text-error"
                    aria-label={`Remove ${row.item.label}`}
                    title="Remove"
                    onClick={() => setRows(removeBlock(rows, index))}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-6">
          <AddContent onAdd={(item) => setRows([...rows, { item, depth: 0 }])} />
          <AddLink onAdd={(item) => setRows([...rows, { item, depth: 0 }])} />
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          void setting.save(menus)
        }}
        className="flex flex-col gap-2 border-t border-base-content/8 pt-4"
      >
        {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
        <div className="flex items-center gap-3">
          <button type="submit" className="btn btn-primary btn-sm" disabled={setting.saving}>
            Save menus
          </button>
          {setting.saved ? (
            <span role="status" className="text-sm text-success">
              Saved
            </span>
          ) : null}
        </div>
      </form>
    </div>
  )
}
