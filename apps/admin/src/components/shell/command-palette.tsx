import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CornerDownLeft, FileText, Search } from 'lucide-react'
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { call } from '../../api'
import { useAdmin } from '../../context'
import { hasCapability, type Me } from '../../queries'
import { ModuleIcon, type ModuleName } from '../module-icon'
import type { NavGroup, NavLinkTarget } from './nav'

interface Result {
  key: string
  label: string
  hint: string
  module: ModuleName | null
  link: NavLinkTarget
}

/** Waits for typing to pause before searching. */
function useSettled(value: string, delayMs = 200) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}

/**
 * Search everywhere: the admin's own places by name, and posts and pages by title. Arrow keys move
 * through the results, Enter opens one, Escape closes. Opened with Ctrl+K, or ⌘K on a Mac, from
 * anywhere in the admin, or from the search box in the top bar.
 */
export function CommandPalette({
  open,
  onClose,
  groups,
  me,
}: {
  open: boolean
  onClose: () => void
  groups: NavGroup[]
  me: Me
}) {
  const { api } = useAdmin()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useSettled(text.trim())

  // Shown and hidden with the render that changes it, so it never lingers over the next page.
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    // Where dialogs aren't built in, the open attribute alone shows and hides it.
    const shown = element.hasAttribute('open')
    if (open && !shown) {
      setText('')
      setActive(0)
      if (typeof element.showModal === 'function') element.showModal()
      else element.setAttribute('open', '')
      input.current?.focus()
    } else if (!open && shown) {
      if (typeof element.close === 'function') element.close()
      else element.removeAttribute('open')
    }
  }, [open])

  const canSearchContent = hasCapability(me, 'post.create')
  const found = useQuery({
    queryKey: ['palette', query],
    enabled: open && canSearchContent && query.length >= 2,
    queryFn: async () => {
      const [posts, pages] = await Promise.all(
        (['post', 'page'] as const).map((type) =>
          call(
            api.client.api.posts.$get({
              query: { type, search: query, order: 'updated', limit: '6' },
            }),
          ),
        ),
      )
      return [...(posts?.items ?? []), ...(pages?.items ?? [])]
    },
    staleTime: 10_000,
  })

  const results: Result[] = useMemo(() => {
    const needle = text.trim().toLowerCase()
    const places: Result[] = []
    for (const group of groups) {
      for (const entry of group.entries) {
        places.push({
          key: entry.key,
          label: entry.label,
          hint: group.label ?? 'Admin',
          module: entry.module,
          link: entry.link,
        })
        for (const child of entry.children ?? []) {
          places.push({
            key: child.key,
            label: `${entry.label}: ${child.label}`,
            hint: entry.label,
            module: entry.module,
            link: child.link,
          })
        }
      }
    }
    const matching = needle
      ? places.filter((place) => place.label.toLowerCase().includes(needle))
      : places
    const content: Result[] =
      needle.length >= 2
        ? (found.data ?? []).map((item) => ({
            key: `post:${item.id}`,
            label: item.title || 'Untitled',
            hint: `${item.type === 'page' ? 'Page' : 'Post'} · ${item.status}`,
            module: null,
            link: {
              to: '/content/$type/edit',
              params: { type: item.type },
              search: { id: item.id },
            },
          }))
        : []
    return [...matching.slice(0, needle ? 8 : 12), ...content]
  }, [groups, text, found.data])

  useEffect(() => {
    setActive((current) => Math.min(current, Math.max(0, results.length - 1)))
  }, [results.length])

  const go = (result: Result | undefined) => {
    if (!result) return
    onClose()
    void navigate(result.link as never)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((current) => (results.length === 0 ? 0 : (current + 1) % results.length))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) =>
        results.length === 0 ? 0 : (current - 1 + results.length) % results.length,
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      go(results[active])
    } else if (event.key === 'Escape') {
      // The dialog closes itself on Escape too; handling it here as well keeps it to one close.
      event.preventDefault()
      onClose()
    }
  }

  const optionId = (index: number) => `${listId}-${index}`

  return (
    <dialog
      ref={dialog}
      className="modal modal-top items-start pt-[10vh]"
      aria-label="Search the admin"
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      {open ? (
        <div className="modal-box mx-auto w-[min(40rem,calc(100vw-2rem))] max-w-none p-0">
          <div className="flex items-center gap-3 border-b border-[var(--of-hairline)] px-4">
            <Search size={18} className="shrink-0 opacity-60" aria-hidden="true" />
            <input
              ref={input}
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={results.length > 0 ? optionId(active) : undefined}
              aria-autocomplete="list"
              aria-label="Search the admin"
              placeholder={canSearchContent ? 'Search places, posts and pages…' : 'Search places…'}
              className="h-14 w-full bg-transparent text-base outline-none"
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                setActive(0)
              }}
              onKeyDown={onKeyDown}
            />
            <kbd className="kbd kbd-sm shrink-0">Esc</kbd>
          </div>
          <div
            id={listId}
            role="listbox"
            aria-label="Results"
            className="max-h-[60vh] overflow-y-auto p-2 empty:hidden"
          >
            {results.map((result, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the input above handles the keys, as a combobox does.
              <div
                key={result.key}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm ${
                  index === active ? 'bg-primary/10' : ''
                }`}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(result)}
              >
                {result.module ? (
                  <ModuleIcon module={result.module} size="xs" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="grid size-6 place-items-center rounded-md bg-base-content/8"
                  >
                    <FileText size={14} />
                  </span>
                )}
                <span className="flex-1 truncate font-medium">{result.label}</span>
                <span className="shrink-0 text-xs opacity-55">{result.hint}</span>
                {index === active ? (
                  <CornerDownLeft size={14} className="shrink-0 opacity-50" aria-hidden="true" />
                ) : null}
              </div>
            ))}
          </div>
          <p aria-live="polite" className="px-5 py-4 text-center text-sm opacity-60 empty:hidden">
            {results.length === 0
              ? found.isFetching
                ? 'Searching…'
                : `Nothing matches “${text.trim()}”.`
              : found.isFetching
                ? 'Searching posts and pages…'
                : ''}
          </p>
        </div>
      ) : null}
    </dialog>
  )
}
