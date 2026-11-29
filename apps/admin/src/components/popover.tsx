import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

/**
 * A button that opens a panel beneath it: the top bar's menus. It closes on Escape, on a click
 * elsewhere, and when something inside it is chosen; Escape puts focus back on the button. The panel
 * is only drawn while open, so screen readers and tests find what it holds once it's opened.
 */
export function Popover({
  label,
  button,
  children,
  align = 'end',
  width = 'w-72',
  buttonClassName = 'btn btn-ghost btn-sm btn-square',
}: {
  /** What the button is called, for screen readers and as its tooltip. */
  label: string
  /** What the button shows: an icon, or an icon and text. */
  button: ReactNode
  /** The panel, given a way to close it, as choosing something should. */
  children: (close: () => void) => ReactNode
  align?: 'start' | 'end'
  width?: string
  buttonClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (wrapper.current && !wrapper.current.contains(event.target as Node)) setOpen(false)
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [open])

  return (
    // On a phone the panel hangs from the whole top bar, full width, rather than from its button.
    <div ref={wrapper} className="sm:relative">
      <button
        ref={trigger}
        type="button"
        className={buttonClassName}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {button}
      </button>
      {open ? (
        <div
          id={id}
          className={`glass-panel popover-panel absolute top-full z-40 mt-2 rounded-box p-2 max-sm:inset-x-0 max-sm:w-auto ${width} ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  )
}
