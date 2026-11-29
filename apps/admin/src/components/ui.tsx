import { type ReactNode, useEffect, useId, useRef } from 'react'

/** A titled sidebar section. */
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="card bg-base-100 shadow-sm">
      <div className="card-body gap-3 p-4">
        <h2 id={id} className="text-sm font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </section>
  )
}

interface DialogProps {
  open: boolean
  title: string
  children: ReactNode
  /** The buttons along the bottom. */
  actions: ReactNode
  onClose: () => void
  wide?: boolean
}

/**
 * A modal dialog on the native <dialog> element, which traps focus, closes on Escape and returns focus
 * to whatever opened it.
 */
export function Dialog({ open, title, children, actions, onClose, wide = false }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      // happy-dom, used by the tests, lacks showModal on older versions.
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      {open ? (
        <div className={`modal-box ${wide ? 'max-w-4xl' : ''}`}>
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <div className="py-4">{children}</div>
          <div className="modal-action">{actions}</div>
        </div>
      ) : null}
    </dialog>
  )
}

const statusBadges: Record<string, string> = {
  published: 'badge-success',
  scheduled: 'badge-info',
  pending: 'badge-warning',
  draft: 'badge-ghost',
  archived: 'badge-neutral',
}

export const statusLabels: Record<string, string> = {
  published: 'Published',
  scheduled: 'Scheduled',
  pending: 'Pending review',
  draft: 'Draft',
  archived: 'Archived',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`badge badge-sm ${statusBadges[status] ?? 'badge-ghost'}`}>
      {statusLabels[status] ?? status}
    </span>
  )
}

/** Dates in the reader's own language and time zone. */
export function formatDate(value: string | Date | null | undefined, locale?: string): string {
  if (!value) return ''
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
