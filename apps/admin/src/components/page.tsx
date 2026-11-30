import type { LucideIcon } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { ModuleIcon, type ModuleName } from './module-icon'

/**
 * The parts every admin page is built from, so pages share one rhythm: a header with the area's icon,
 * its title, a line saying what the page is for and the page's main actions; content on solid cards;
 * filters on a toolbar above what they filter; and a friendly note where there's nothing yet.
 */

/** The top of a page. The title is the page's only h1. */
export function PageHeader({
  module,
  title,
  description,
  actions,
  children,
}: {
  /** The area's icon, as in the menu. */
  module?: ModuleName | undefined
  title: ReactNode
  description?: ReactNode
  /** The page's main actions, on the far side. */
  actions?: ReactNode
  /** Anything else under the description, such as a filter note. */
  children?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 items-start gap-3">
        {module ? (
          <span className="mt-0.5 hidden sm:inline-grid">
            <ModuleIcon module={module} size="md" glow />
          </span>
        ) : null}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
            {title}
          </h1>
          {description ? <p className="mt-1 max-w-prose opacity-70">{description}</p> : null}
          {children}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/**
 * A titled card holding one part of a page, such as a group of settings. Its title is an h2, or an h3
 * where a page already has h2s around it.
 */
export function Section({
  title,
  description,
  actions,
  children,
  level = 2,
  className = '',
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  level?: 2 | 3
  className?: string
}) {
  const id = useId()
  const Heading = level === 2 ? 'h2' : 'h3'
  return (
    <section aria-labelledby={id} className={`card bg-base-100 ${className}`}>
      <div className="card-body gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <Heading id={id} className="text-base font-semibold">
              {title}
            </Heading>
            {description ? <p className="mt-0.5 text-sm opacity-70">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children}
      </div>
    </section>
  )
}

/** A row of filters and search above a list, on a quiet card. */
export function Toolbar({ children }: { children: ReactNode }) {
  return (
    <div className="card flex-row flex-wrap items-center justify-between gap-2 bg-base-100 p-2">
      {children}
    </div>
  )
}

/** A table on a card, scrolling sideways on its own when it's wider than the screen. */
export function TableCard({ children }: { children: ReactNode }) {
  return <div className="card overflow-x-auto bg-base-100">{children}</div>
}

/** What a list shows when it has nothing in it: an icon, a line saying so and what to do next. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <span
        aria-hidden="true"
        className="mb-1 grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"
      >
        <Icon size={22} strokeWidth={1.75} />
      </span>
      <p className="font-semibold">{title}</p>
      {children ? <div className="max-w-sm text-sm opacity-70">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}

/** Shown in place of a page to someone whose role doesn't include it. */
export function NoAccess({
  module,
  title,
  children,
}: {
  module?: ModuleName | undefined
  title: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader module={module} title={title} />
      <div className="card bg-base-100">
        <div className="card-body">
          <p>{children}</p>
        </div>
      </div>
    </div>
  )
}

/** A spinner for a part of a page that's still loading. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex justify-center py-10">
      <span className="loading loading-dots text-primary" role="progressbar" aria-label={label} />
    </div>
  )
}
