import { Link, useRouterState } from '@tanstack/react-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ModuleIcon } from '../module-icon'
import { isCurrent, type NavEntry, type NavGroup } from './nav'

/**
 * The admin's menu: the site's name, then each place grouped, with its coloured icon and anything
 * waiting there. On a desktop it can be narrowed to its icons, which then name themselves on hover;
 * on a phone it slides in as a drawer, always at full width.
 */
export function Sidebar({
  groups,
  siteTitle,
  collapsed,
  onToggleCollapsed,
  onNavigate,
}: {
  groups: NavGroup[]
  siteTitle: string
  /** Narrowed to icons. Only on a desktop: the drawer on a phone is always full width. */
  collapsed: boolean
  /** Absent in the phone drawer, which has no narrow form. */
  onToggleCollapsed?: (() => void) | undefined
  /** After choosing a place: the phone drawer closes. */
  onNavigate?: (() => void) | undefined
}) {
  const location = useRouterState({ select: (state) => state.location })
  const tab =
    typeof (location.search as Record<string, unknown>)['tab'] === 'string'
      ? String((location.search as Record<string, unknown>)['tab'])
      : 'general'

  return (
    <nav
      aria-label="Admin"
      // In the phone drawer, glass can't blur the page beneath, so the menu is solid there.
      className={`glass-panel flex h-full flex-col gap-2 rounded-box p-3 transition-[width] duration-200 ease-out max-lg:bg-base-100 ${
        collapsed ? 'w-[4.5rem]' : 'w-64'
      }`}
    >
      <div
        className={`flex items-center gap-2.5 px-1.5 pt-1 pb-2 ${collapsed ? 'justify-center' : ''}`}
      >
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary to-secondary text-sm font-bold text-primary-content shadow-md"
        >
          {siteTitle.trim().charAt(0).toUpperCase() || 'O'}
        </span>
        <span className={collapsed ? 'sr-only' : 'truncate text-sm font-semibold'}>
          {siteTitle}
        </span>
      </div>

      <div className="-mx-3 flex-1 overflow-x-hidden overflow-y-auto px-3">
        {groups.map((group, index) => (
          <div key={group.label ?? `group-${index}`} className="mb-3">
            {group.label ? (
              <p
                className={`mb-1 px-2.5 text-[0.6875rem] font-semibold tracking-wider text-base-content/45 uppercase ${
                  collapsed ? 'sr-only' : ''
                }`}
              >
                {group.label}
              </p>
            ) : null}
            <ul className="flex flex-col gap-0.5">
              {group.entries.map((entry) => (
                <SidebarItem
                  key={entry.key}
                  entry={entry}
                  current={isCurrent(entry, location.pathname)}
                  collapsed={collapsed}
                  tab={tab}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>

      {onToggleCollapsed ? (
        <button
          type="button"
          onClick={onToggleCollapsed}
          className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-base-content/60 transition-colors hover:bg-base-content/5 hover:text-base-content ${
            collapsed ? 'justify-center' : ''
          }`}
          aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          title={collapsed ? 'Expand the menu' : 'Collapse the menu'}
        >
          {collapsed ? (
            <PanelLeftOpen size={18} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={18} aria-hidden="true" />
          )}
          {collapsed ? null : <span>Collapse</span>}
        </button>
      ) : null}
    </nav>
  )
}

function SidebarItem({
  entry,
  current,
  collapsed,
  tab,
  onNavigate,
}: {
  entry: NavEntry
  current: boolean
  collapsed: boolean
  tab: string
  onNavigate?: (() => void) | undefined
}) {
  const showChildren = current && !collapsed && entry.children && entry.children.length > 0
  // Narrowed, each icon names itself beside the menu. Drawn on the page itself, as the menu's list
  // scrolls and would otherwise cut it off.
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null)
  const showTip = (target: HTMLElement) => {
    if (!collapsed) return
    const box = target.getBoundingClientRect()
    setTip({ top: box.top + box.height / 2, left: box.right + 12 })
  }
  const hideTip = () => setTip(null)
  return (
    <li>
      {collapsed && tip
        ? createPortal(
            <span
              role="tooltip"
              className="nav-tip pointer-events-none fixed z-50 -translate-y-1/2 rounded-lg bg-neutral px-2.5 py-1 text-xs font-medium whitespace-nowrap text-neutral-content shadow-lg"
              style={{ top: tip.top, left: tip.left }}
            >
              {entry.label}
              {entry.badge ? ` · ${entry.badge.label}` : ''}
            </span>,
            document.body,
          )
        : null}
      <Link
        onMouseEnter={(event) => showTip(event.currentTarget)}
        onMouseLeave={hideTip}
        onFocus={(event) => showTip(event.currentTarget)}
        onBlur={hideTip}
        to={entry.link.to as never}
        params={entry.link.params as never}
        search={entry.link.search as never}
        onClick={onNavigate}
        aria-current={current ? 'page' : undefined}
        className={`group relative flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm font-medium transition-colors duration-150 ${
          collapsed ? 'justify-center' : ''
        } ${
          current
            ? 'bg-primary/10 text-base-content'
            : 'text-base-content/75 hover:bg-base-content/5 hover:text-base-content'
        }`}
      >
        {current ? (
          <span
            aria-hidden="true"
            className="nav-indicator absolute inset-y-1.5 -start-3 w-1 rounded-full bg-gradient-to-b from-primary to-secondary"
          />
        ) : null}
        <span className="relative">
          <ModuleIcon module={entry.module} size="xs" glow={current} />
          {collapsed && entry.badge ? (
            <span
              aria-hidden="true"
              className="absolute -end-1.5 -top-1.5 min-w-4 rounded-full bg-warning px-1 text-center text-[0.625rem] leading-4 font-bold text-warning-content"
            >
              {entry.badge.count > 99 ? '99+' : entry.badge.count}
            </span>
          ) : null}
        </span>
        <span className={collapsed ? 'sr-only' : 'flex-1 truncate'}>{entry.label}</span>
        {entry.badge ? (
          <span className={collapsed ? 'sr-only' : 'badge badge-sm badge-warning'}>
            {entry.badge.count}
            <span className="sr-only"> {entry.badge.label.replace(/^\d+\s*/, '')}</span>
          </span>
        ) : null}
      </Link>
      {showChildren ? (
        <ul className="mt-0.5 mb-1 ms-[1.35rem] flex flex-col gap-0.5 border-s border-[var(--of-hairline)] ps-3">
          {entry.children?.map((child) => {
            const active = child.link.search?.['tab'] === tab
            return (
              <li key={child.key}>
                <Link
                  to={child.link.to as never}
                  params={child.link.params as never}
                  search={child.link.search as never}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={`block rounded-lg px-2.5 py-1 text-[0.8125rem] transition-colors ${
                    active
                      ? 'font-semibold text-primary'
                      : 'text-base-content/65 hover:text-base-content'
                  }`}
                >
                  {child.label}
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}
