import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Italic,
  Link2,
  List,
  ListOrdered,
  Underline,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useCanvasBridge } from './bridge'
import type { Box } from './canvas'
import { useEditor, useEditorStore } from './context'
import { isKeptLink } from './inline-text'

const BAR =
  'flex items-center gap-0.5 rounded-lg border border-base-content/15 bg-base-100 p-0.5 shadow-lg'
const BUTTON = 'btn btn-ghost btn-xs btn-square'
const ACTIVE = 'btn-active text-primary'

/** The sizes and colours a block can be given, as names the theme turns into the real thing. */
const SIZES = [
  ['', 'Size'],
  ['small', 'Small'],
  ['normal', 'Normal'],
  ['large', 'Large'],
  ['xlarge', 'Larger'],
  ['xxlarge', 'Headline'],
  ['huge', 'Display'],
] as const
const COLORS = [
  ['', 'Default', 'transparent'],
  ['accent', 'Accent', 'var(--color-primary)'],
  ['contrast', 'Dark', '#111827'],
  ['surface', 'Soft', '#e5e7eb'],
  ['background', 'Page', '#ffffff'],
] as const

/**
 * The bar over a block being typed in: bold, italic, underline, a link, clearing formatting, then the
 * block's alignment, colour, size and list kind. The first group acts on the selected words, the rest on
 * the whole block. Its buttons keep the text's focus, so the selection stays where it was.
 */
export function TextToolbar({ box, zoom, id }: { box: Box; zoom: number; id: string }) {
  const store = useEditorStore()
  const bridge = useCanvasBridge()
  const type = useEditor((state) => state.model.nodes[id]?.type)
  const align = useEditor((state) => {
    const value = state.model.nodes[id]?.props['align']
    return typeof value === 'string' ? value : 'start'
  })
  const device = useEditor((state) => state.device)
  // Plain strings, so a selector gives the same value for the same state.
  const levelOf = (
    state: { model: { nodes: Record<string, { styles?: unknown } | undefined> } },
    key: string,
  ) => {
    const level = device === 'desktop' ? 'base' : device
    const design = state.model.nodes[id]?.styles as
      | Record<string, Record<string, string> | undefined>
      | undefined
    return design?.[level]?.[key] ?? ''
  }
  const style = {
    color: useEditor((state) => levelOf(state, 'textColor')),
    size: useEditor((state) => levelOf(state, 'fontSize')),
  }
  const [marks, setMarks] = useState({ bold: false, italic: false, underline: false, link: false })
  const [linking, setLinking] = useState<string | null>(null)
  const saved = useRef<Range | null>(null)

  const doc = () => bridge.current.frame?.contentDocument ?? null
  const isList = type === 'bulletList' || type === 'orderedList'

  // Which marks the words under the caret have, kept up to date as the selection moves. It starts
  // afresh for each block typed in, and reads the frame's document, which is the same throughout.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `doc` reads a ref, and `id` is when to start afresh.
  useEffect(() => {
    const d = doc()
    if (!d) return
    const view = d.defaultView
    if (!view) return
    const read = () => {
      const anchor = d.getSelection()?.anchorNode
      const element = anchor instanceof view.Element ? anchor : anchor?.parentElement
      setMarks({
        bold: d.queryCommandState('bold'),
        italic: d.queryCommandState('italic'),
        underline: d.queryCommandState('underline'),
        link: !!element?.closest('a'),
      })
    }
    d.addEventListener('selectionchange', read)
    read()
    return () => d.removeEventListener('selectionchange', read)
  }, [id])

  const run = (command: string, value?: string) => {
    doc()?.execCommand(command, false, value)
    // The words changed through the browser, which tells the block by an input event.
    doc()
      ?.querySelector('[data-ev-editing]')
      ?.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const openLink = () => {
    const d = doc()
    const selection = d?.getSelection()
    saved.current =
      selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null
    const anchor = selection?.anchorNode
    const element =
      anchor instanceof (d?.defaultView?.Element ?? Element)
        ? (anchor as Element)
        : anchor?.parentElement
    setLinking(element?.closest('a')?.getAttribute('href') ?? '')
  }
  const applyLink = (href: string) => {
    const d = doc()
    const selection = d?.getSelection()
    if (saved.current && selection) {
      selection.removeAllRanges()
      selection.addRange(saved.current)
    }
    const address = href.trim()
    if (address === '') run('unlink')
    else if (isKeptLink(address)) run('createLink', address)
    setLinking(null)
  }

  const top = box.top * zoom
  const above = top >= 46
  return (
    <div
      // The buttons act on the text's selection, so pressing them must not move focus off the text.
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest('input, select')) return
        event.preventDefault()
      }}
      className={`${BAR} absolute z-20 w-max max-w-[calc(100vw-2rem)] flex-wrap`}
      style={{
        left: Math.max(300, (box.left + box.width) * zoom),
        top: above ? top - 44 : (box.top + box.height) * zoom + 6,
        transform: 'translateX(-100%)',
      }}
      role="toolbar"
      aria-label="Format the text"
    >
      {isList ? null : (
        <>
          <button
            type="button"
            className={`${BUTTON} ${marks.bold ? ACTIVE : ''}`}
            aria-label="Bold"
            aria-pressed={marks.bold}
            title="Bold (Ctrl+B)"
            onClick={() => run('bold')}
          >
            <Bold size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${BUTTON} ${marks.italic ? ACTIVE : ''}`}
            aria-label="Italic"
            aria-pressed={marks.italic}
            title="Italic (Ctrl+I)"
            onClick={() => run('italic')}
          >
            <Italic size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${BUTTON} ${marks.underline ? ACTIVE : ''}`}
            aria-label="Underline"
            aria-pressed={marks.underline}
            title="Underline (Ctrl+U)"
            onClick={() => run('underline')}
          >
            <Underline size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${BUTTON} ${marks.link ? ACTIVE : ''}`}
            aria-label="Link"
            aria-pressed={marks.link}
            title="Link"
            onClick={openLink}
          >
            <Link2 size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label="Clear formatting"
            title="Clear formatting"
            onClick={() => {
              run('removeFormat')
              run('unlink')
            }}
          >
            <Eraser size={14} aria-hidden="true" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-base-content/15" aria-hidden="true" />
        </>
      )}
      {(
        [
          ['start', 'Align to the start', AlignLeft],
          ['center', 'Centre', AlignCenter],
          ['end', 'Align to the end', AlignRight],
        ] as const
      ).map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          className={`${BUTTON} ${align === value ? ACTIVE : ''}`}
          aria-label={label}
          aria-pressed={align === value}
          title={label}
          onClick={() =>
            store.getState().setProps(id, { align: value === 'start' ? undefined : value })
          }
        >
          <Icon size={14} aria-hidden="true" className="rtl:-scale-x-100" />
        </button>
      ))}
      <span className="mx-0.5 h-4 w-px bg-base-content/15" aria-hidden="true" />
      <button
        type="button"
        className={`${BUTTON} ${type === 'bulletList' ? ACTIVE : ''}`}
        aria-label="Bulleted list"
        aria-pressed={type === 'bulletList'}
        title="Bulleted list"
        onClick={() =>
          store.getState().convertText(id, type === 'bulletList' ? 'paragraph' : 'bulletList')
        }
      >
        <List size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`${BUTTON} ${type === 'orderedList' ? ACTIVE : ''}`}
        aria-label="Numbered list"
        aria-pressed={type === 'orderedList'}
        title="Numbered list"
        onClick={() =>
          store.getState().convertText(id, type === 'orderedList' ? 'paragraph' : 'orderedList')
        }
      >
        <ListOrdered size={14} aria-hidden="true" />
      </button>
      <span className="mx-0.5 h-4 w-px bg-base-content/15" aria-hidden="true" />
      <select
        className="select select-xs w-[5.5rem]"
        aria-label="Text size"
        value={style.size}
        onChange={(event) =>
          store.getState().setStyles(id, device, { fontSize: event.target.value || undefined })
        }
      >
        {SIZES.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <fieldset className="flex items-center gap-0.5 px-0.5">
        <legend className="sr-only">Text colour</legend>
        {COLORS.map(([value, label, swatch]) => (
          <button
            key={value}
            type="button"
            className={`size-5 rounded-full border ${style.color === value ? 'border-primary ring-2 ring-primary/40' : 'border-base-content/25'}`}
            style={{ background: swatch }}
            aria-label={`${label} colour`}
            aria-pressed={style.color === value}
            title={label}
            onClick={() =>
              store.getState().setStyles(id, device, { textColor: value || undefined })
            }
          />
        ))}
      </fieldset>
      {linking !== null ? (
        <form
          className="flex w-full items-center gap-1 p-1"
          onSubmit={(event) => {
            event.preventDefault()
            applyLink(linking)
          }}
        >
          <input
            className={`input input-xs flex-1 ${linking !== '' && !isKeptLink(linking) ? 'input-error' : ''}`}
            aria-label="Link address"
            placeholder="https://… or /page"
            value={linking}
            // biome-ignore lint/a11y/noAutofocus: the field opens because it was asked for.
            autoFocus
            onChange={(event) => setLinking(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                setLinking(null)
              }
            }}
          />
          <button
            type="submit"
            className="btn btn-primary btn-xs"
            disabled={linking !== '' && !isKeptLink(linking)}
          >
            {linking === '' ? 'Remove' : 'Apply'}
          </button>
        </form>
      ) : null}
    </div>
  )
}
