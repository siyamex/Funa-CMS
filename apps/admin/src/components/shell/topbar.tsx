import { Link } from '@tanstack/react-router'
import {
  Bell,
  CircleHelp,
  ExternalLink,
  FileText,
  LogOut,
  Menu,
  Newspaper,
  Plus,
  Search,
  Upload,
  UserPlus,
  UserRound,
} from 'lucide-react'
import { hasCapability, type Me, roleLabels } from '../../queries'
import { Popover } from '../popover'
import { ThemeSwitcher } from '../theme-switcher'

export interface Waiting {
  comments: number
  /** New messages from each form that has any. */
  forms: { key: string; name: string; unread: number }[]
}

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

const menuItem =
  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm transition-colors hover:bg-base-content/6'

/** Initials on a coloured disc, for the profile menu. */
function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || '?'
  return (
    <span
      aria-hidden="true"
      className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-success to-info text-xs font-bold text-white"
    >
      {initials}
    </span>
  )
}

/**
 * The bar along the top: the phone menu, search, and on the right, making something new, what's
 * waiting, help, the colour theme, the site itself, and the profile menu.
 */
export function TopBar({
  me,
  siteUrl,
  waiting,
  drawerId,
  onSearch,
  onSignOut,
  signingOut,
}: {
  me: Me
  siteUrl: string | null
  waiting: Waiting
  drawerId: string
  onSearch: () => void
  onSignOut: () => void
  signingOut: boolean
}) {
  const can = (capability: Parameters<typeof hasCapability>[1]) => hasCapability(me, capability)
  const total = waiting.comments + waiting.forms.reduce((sum, form) => sum + form.unread, 0)
  const creates = can('post.create')
    ? [
        { key: 'post', label: 'New post', icon: Newspaper, params: { type: 'post' } },
        { key: 'page', label: 'New page', icon: FileText, params: { type: 'page' } },
      ]
    : []

  return (
    <header className="glass-panel sticky top-3 z-30 mx-3 mt-3 flex h-14 items-center gap-1.5 rounded-box px-2 sm:gap-2 lg:mx-0 lg:me-3">
      <label
        htmlFor={drawerId}
        className="btn btn-ghost btn-sm btn-square lg:hidden"
        aria-label="Open the menu"
      >
        <Menu size={18} aria-hidden="true" />
      </label>

      <button
        type="button"
        onClick={onSearch}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-field border border-[var(--of-hairline)] bg-base-100/60 px-3 text-sm text-base-content/55 transition-colors hover:border-primary/40 hover:text-base-content sm:max-w-sm"
        aria-label="Search the admin"
      >
        <Search size={16} aria-hidden="true" />
        <span className="truncate">Search…</span>
        <kbd className="kbd kbd-xs ms-auto hidden sm:inline-flex">{MOD} K</kbd>
      </button>

      <div className="ms-auto flex items-center gap-0.5 sm:gap-1">
        {creates.length > 0 || can('media.upload') || can('user.manage') ? (
          <Popover
            label="Create something new"
            buttonClassName="btn btn-primary btn-sm gap-1"
            button={
              <>
                <Plus size={16} aria-hidden="true" />
                <span className="hidden sm:inline">New</span>
              </>
            }
            width="w-56"
          >
            {(close) => (
              <ul className="flex flex-col">
                {creates.map((item) => (
                  <li key={item.key}>
                    <Link
                      to="/content/$type/edit"
                      params={item.params}
                      search={{}}
                      className={menuItem}
                      onClick={close}
                    >
                      <item.icon size={16} aria-hidden="true" />
                      {item.label}
                    </Link>
                  </li>
                ))}
                {can('media.upload') ? (
                  <li>
                    <Link to="/media" search={{}} className={menuItem} onClick={close}>
                      <Upload size={16} aria-hidden="true" />
                      Upload media
                    </Link>
                  </li>
                ) : null}
                {can('user.manage') ? (
                  <li>
                    <Link to="/users" className={menuItem} onClick={close}>
                      <UserPlus size={16} aria-hidden="true" />
                      Add a user
                    </Link>
                  </li>
                ) : null}
              </ul>
            )}
          </Popover>
        ) : null}

        <Popover
          label={total > 0 ? `Waiting for you: ${total}` : 'Waiting for you: nothing'}
          button={
            <span className="relative">
              <Bell size={18} aria-hidden="true" />
              {total > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -end-2 -top-2 min-w-4 rounded-full bg-error px-1 text-center text-[0.625rem] leading-4 font-bold text-error-content"
                >
                  {total > 99 ? '99+' : total}
                </span>
              ) : null}
            </span>
          }
        >
          {(close) => (
            <div className="flex flex-col gap-1">
              <p className="px-2.5 pt-1 pb-1.5 text-xs font-semibold tracking-wide uppercase opacity-55">
                Waiting for you
              </p>
              {total === 0 ? (
                <p className="px-2.5 pb-2 text-sm opacity-70">You’re all caught up.</p>
              ) : (
                <ul className="flex flex-col">
                  {waiting.comments > 0 ? (
                    <li>
                      <Link
                        to="/comments"
                        search={{ status: 'pending' }}
                        className={menuItem}
                        onClick={close}
                      >
                        <span className="badge badge-sm badge-warning">{waiting.comments}</span>
                        {waiting.comments === 1 ? 'comment to approve' : 'comments to approve'}
                      </Link>
                    </li>
                  ) : null}
                  {waiting.forms.map((form) => (
                    <li key={form.key}>
                      <Link
                        to="/forms"
                        search={{ form: form.key }}
                        className={menuItem}
                        onClick={close}
                      >
                        <span className="badge badge-sm badge-info">{form.unread}</span>
                        <span className="truncate">new in {form.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Popover>

        <Popover label="Help" button={<CircleHelp size={18} aria-hidden="true" />} width="w-80">
          {() => (
            <div className="flex flex-col gap-2 p-1 text-sm">
              <p className="text-xs font-semibold tracking-wide uppercase opacity-55">Keyboard</p>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
                {[
                  [`${MOD} K`, 'Search the admin'],
                  [`${MOD} Z`, 'Undo, in the page builder'],
                  [`${MOD} Y`, 'Redo'],
                  [`${MOD} C / ${MOD} V`, 'Copy and paste elements'],
                  [`${MOD} Alt V`, 'Paste only the style'],
                  [`${MOD} D`, 'Duplicate'],
                  ['Alt ↑ / Alt ↓', 'Move up or down'],
                  ['Delete', 'Remove what’s picked'],
                  ['Esc', 'Stop picking'],
                ].map(([keys, what]) => (
                  <div key={what} className="contents">
                    <dt>
                      <kbd className="kbd kbd-xs whitespace-nowrap">{keys}</kbd>
                    </dt>
                    <dd className="opacity-80">{what}</dd>
                  </div>
                ))}
              </dl>
              <p className="pt-1 text-xs opacity-60">
                Select an element in the page builder for its settings; drag from the left to add
                one.
              </p>
            </div>
          )}
        </Popover>

        <div className="hidden md:block">
          <ThemeSwitcher compact />
        </div>

        {siteUrl ? (
          <a
            className="btn btn-ghost btn-sm btn-square"
            href={siteUrl}
            target="_blank"
            rel="noopener"
            aria-label="View site"
            title="View site"
          >
            <ExternalLink size={18} aria-hidden="true" />
          </a>
        ) : null}

        <Popover
          label="Your account"
          buttonClassName="btn btn-ghost btn-sm h-9 gap-2 px-1 sm:px-2"
          button={
            <>
              <Avatar name={me.name || me.email} />
              <span className="hidden max-w-32 truncate text-sm font-medium lg:inline">
                {me.name || me.email}
              </span>
            </>
          }
          width="w-72"
        >
          {(close) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2.5 px-2.5 py-2">
                <Avatar name={me.name || me.email} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{me.name || me.email}</p>
                  <p className="truncate text-xs opacity-60">{me.email}</p>
                  <p className="text-xs font-medium text-success">{roleLabels[me.role]}</p>
                </div>
              </div>
              <div className="px-2.5 pb-1 md:hidden">
                <ThemeSwitcher />
              </div>
              <Link to="/profile" className={menuItem} onClick={close}>
                <UserRound size={16} aria-hidden="true" />
                Your profile
              </Link>
              <button
                type="button"
                className={`${menuItem} text-error`}
                disabled={signingOut}
                onClick={onSignOut}
              >
                <LogOut size={16} aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}
        </Popover>
      </div>
    </header>
  )
}
