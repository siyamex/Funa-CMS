import { type RefObject, useEffect, useRef, useState } from 'react'

/** The attributes themes put on each part of a page the theme editor can select. */
const SECTION = 'data-fk-section'
const SELECTED = 'data-fk-selected'
const INSPECTING = 'data-fk-inspect'

/**
 * The editor's own marks inside the preview: an outline on the part under the pointer, a firmer one
 * on the selected part, and a small label naming it. They live only in the preview frame, never on
 * the site, and use plain colours so they show on any theme, light or dark.
 */
const STYLES = `
html[${INSPECTING}] [${SECTION}] { cursor: pointer; }
html[${INSPECTING}] [${SECTION}]:hover {
  outline: 2px dashed rgb(99 102 241 / 0.75);
  outline-offset: -2px;
}
[${SELECTED}] {
  outline: 3px solid rgb(79 70 229) !important;
  outline-offset: -3px;
  box-shadow: inset 0 0 0 9999px rgb(99 102 241 / 0.06);
}
.fk-inspector-label {
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  padding: 3px 8px;
  border-radius: 0 0 6px 6px;
  background: rgb(79 70 229);
  color: #fff;
  font: 600 11px/1.4 system-ui, sans-serif;
  letter-spacing: 0.01em;
  white-space: nowrap;
  transform: translateY(0);
}
.fk-inspector-label[hidden] { display: none; }
`

interface InspectorOptions {
  frame: RefObject<HTMLIFrameElement | null>
  /** Whether clicks in the preview select parts of the page, rather than follow links. */
  inspecting: boolean
  /** The part selected in the editor, by its section id. */
  selected: string | null
  onSelect: (id: string) => void
  /** What to call a part in its label, from its section id and kind. */
  describe: (id: string, kind: string) => string
}

/**
 * Lets the theme editor's preview be clicked to choose what to edit, the way a page builder does:
 * each part a theme marks with `data-fk-section` outlines under the pointer, with its name, and a
 * click selects it in the editor. The part selected in the editor is outlined and scrolled to. The
 * preview is on the admin's own address, so its page can be reached directly; on another address
 * none of this happens, and the preview still shows.
 *
 * The preview reloads with each change, so where it was scrolled to is kept and put back.
 */
export function usePreviewInspector({
  frame,
  inspecting,
  selected,
  onSelect,
  describe,
}: InspectorOptions): { onLoad: () => void } {
  const [loads, setLoads] = useState(0)
  // The latest of each, for listeners added once per page.
  const latest = useRef({ inspecting, onSelect, describe })
  latest.current = { inspecting, onSelect, describe }
  // Where each page of the preview was scrolled to, kept across reloads.
  const scrolled = useRef(new Map<string, number>())
  // A part chosen in the preview is already in view, so it isn't scrolled to.
  const chosenHere = useRef<string | null>(null)

  const documentOf = (): Document | null => {
    try {
      return frame.current?.contentDocument ?? null
    } catch {
      return null
    }
  }

  const onLoad = () => {
    const doc = documentOf()
    const view = doc?.defaultView
    if (!doc || !view) return
    const page = view.location.pathname

    const style = doc.createElement('style')
    style.setAttribute('data-fk-inspector', '')
    style.textContent = STYLES
    doc.head.appendChild(style)
    const label = doc.createElement('div')
    label.className = 'fk-inspector-label'
    label.hidden = true
    label.setAttribute('aria-hidden', 'true')
    doc.body.appendChild(label)

    // The frame's elements belong to its own window, so they're recognised by what they can do.
    const partOf = (target: EventTarget | null): HTMLElement | null =>
      target && typeof (target as Element).closest === 'function'
        ? ((target as Element).closest(`[${SECTION}]`) as HTMLElement | null)
        : null

    doc.addEventListener('mouseover', (event) => {
      const part = latest.current.inspecting ? partOf(event.target) : null
      if (!part) {
        label.hidden = true
        return
      }
      const box = part.getBoundingClientRect()
      label.textContent = latest.current.describe(
        part.getAttribute(SECTION) ?? '',
        part.getAttribute('data-fk-label') ?? '',
      )
      label.hidden = false
      label.style.top = `${Math.max(0, box.top)}px`
      label.style.insetInlineStart = `${Math.max(0, doc.documentElement.dir === 'rtl' ? view.innerWidth - box.right : box.left)}px`
    })
    doc.addEventListener('mouseleave', () => {
      label.hidden = true
    })
    view.addEventListener(
      'scroll',
      () => {
        label.hidden = true
        scrolled.current.set(page, view.scrollY)
      },
      { passive: true },
    )
    // Before the page's own handlers, so a link or button in a part selects it instead.
    doc.addEventListener(
      'click',
      (event) => {
        if (!latest.current.inspecting) return
        const part = partOf(event.target)
        if (!part) return
        event.preventDefault()
        event.stopPropagation()
        const id = part.getAttribute(SECTION)
        if (!id) return
        chosenHere.current = id
        latest.current.onSelect(id)
      },
      true,
    )

    const back = scrolled.current.get(page)
    if (back) view.scrollTo({ top: back, behavior: 'instant' })
    setLoads((count) => count + 1)
  }

  // Clicking to select, or browsing the site normally.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loads` stands for a new page.
  useEffect(() => {
    const root = documentOf()?.documentElement
    if (!root) return
    if (inspecting) root.setAttribute(INSPECTING, '')
    else root.removeAttribute(INSPECTING)
  }, [inspecting, loads])

  // The selected part, outlined, and brought into view when it was chosen in the editor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loads` stands for a new page.
  useEffect(() => {
    const doc = documentOf()
    if (!doc) return
    for (const each of doc.querySelectorAll(`[${SELECTED}]`)) each.removeAttribute(SELECTED)
    if (!selected) return
    const part = [...doc.querySelectorAll(`[${SECTION}]`)].find(
      (each) => each.getAttribute(SECTION) === selected,
    )
    if (!part) return
    part.setAttribute(SELECTED, '')
    if (chosenHere.current === selected) return
    if (typeof part.scrollIntoView === 'function') {
      part.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selected, loads])

  // A part chosen in the editor is scrolled to again the next time it's chosen there.
  useEffect(() => {
    if (selected !== chosenHere.current) chosenHere.current = null
  }, [selected])

  return { onLoad }
}
