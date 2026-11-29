import { useDroppable } from '@dnd-kit/core'
import { SortableContext, type SortingStrategy, useSortable } from '@dnd-kit/sortable'
import {
  buttonsPresentation,
  columnPresentation,
  columnsPresentation,
  galleryPresentation,
  renderAst,
  sectionPresentation,
} from '@funa-cms/core-sdk/render'
import {
  type AstDoc,
  type AstNode,
  designOf,
  isHiddenOn,
  isPluginBlockType,
  mapPlaceOf,
  socialLinksOf,
} from '@funa-cms/shared'
import { EditorContent, type JSONContent, useEditor } from '@tiptap/react'
import { type CSSProperties, type MouseEvent, useEffect, useRef } from 'react'
import { contentExtensions } from '../editor/extensions'
import { DEVICE_NAMES, labelOf, useBuilder } from './context'
import {
  containerDropId,
  idOf,
  LISTING_TYPES,
  nodeAt,
  type Path,
  POST_TYPES,
  pathOf,
  replaceRange,
} from './model'
import { PluginBlockCanvas } from './plugin-blocks'
import { SavedSectionBlock } from './saved-sections'

/**
 * Nothing shifts while something is dragged: a line shows where it will land instead, which is clearer
 * than blocks sliding about under the pointer in nested containers.
 */
const noShift: SortingStrategy = () => null
const verticalListSortingStrategy = noShift
const horizontalListSortingStrategy = noShift
const rectSortingStrategy = noShift

/** Blocks whose words are typed straight onto the canvas when selected. */
const TEXT_TYPES = new Set([
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'table',
])

/**
 * One block, as the website renders it. The HTML comes from core-sdk's renderer, which is the site's
 * own sanitiser: an allowlist that escapes every value. So what's here is what's there, safely.
 */
function Rendered({ node }: { node: AstNode }) {
  const { device, site, sample } = useBuilder()
  const html = renderAst(
    { type: 'doc', content: [node] },
    {
      device,
      ...(site ? { site } : {}),
      ...(sample.post ? { post: sample.post } : {}),
      ...(sample.listing ? { listing: sample.listing } : {}),
      ...(sample.lists ? { lists: sample.lists } : {}),
    },
  )
  if (html === '' && (POST_TYPES.has(node.type) || LISTING_TYPES.has(node.type))) {
    // A post without this, such as one with no picture, or nothing to show it with yet.
    return <p className="builder-placeholder">{labelOf(node)}: nothing to show here yet</p>
  }
  // biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's output is sanitised by design.
  return <div dangerouslySetInnerHTML={{ __html: html }} />
}

/**
 * The text editor for the selected block, holding just that block. Pressing Enter makes new blocks,
 * which it keeps holding until something else is selected, so typing carries on naturally.
 */
function TextBlock({ node }: { node: AstNode }) {
  const { change, setEditingCount, editing, device } = useBuilder()
  const id = idOf(node)
  // A new editor holds just its own block, so any it held before are blocks of their own again.
  const owned = useRef(1)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the editor opens.
  useEffect(() => {
    if (editing?.id === id && editing.count !== 1) setEditingCount(id, 1)
  }, [])
  const editor = useEditor({
    extensions: contentExtensions('', { trailingParagraph: false, device }),
    content: { type: 'doc', content: [node] } as JSONContent,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: 'builder-text', 'aria-label': `${labelOf(node)}, editing` },
    },
    onUpdate: ({ editor: current }) => {
      const nodes = ((current.getJSON() as AstDoc).content ?? []) as AstNode[]
      const count = owned.current
      change((doc) => {
        const path = pathOf(doc, id)
        return path ? replaceRange(doc, path, count, nodes) : doc
      }, `text:${id}`)
      owned.current = Math.max(1, nodes.length)
      setEditingCount(id, owned.current)
    },
  })
  return <EditorContent editor={editor} />
}

/**
 * A block's settings as text, to tell when they change. The text editor fills in every setting it
 * knows with null, which means the same as absent, so those are left out: typing changes nothing here.
 */
export function settingsKey(attrs: Record<string, unknown> | undefined): string {
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([, each]) => each !== null && each !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, each]) => [key, clean(each)]),
      )
    }
    return value
  }
  return JSON.stringify(clean(attrs ?? {}))
}

/** A tab's or accordion item's label, as the site shows it. */
const itemLabel = (node: AstNode, fallback: string) =>
  typeof node.attrs?.['label'] === 'string' && node.attrs['label'].trim() !== ''
    ? node.attrs['label']
    : fallback

/** What a block shows inside its outline. */
function Body({ node, path }: { node: AstNode; path: Path }) {
  const { selectedId, selectedIds, editable, chooseImage, change, revision, device } = useBuilder()
  const id = idOf(node)
  // Typed in when it's the one element picked. Several picked are for styling together.
  if (TEXT_TYPES.has(node.type) && selectedId === id && selectedIds.length === 1 && editable) {
    // Undo and redo start it afresh, from what the page now says, as does showing another device.
    // Its settings changed in the settings panel, too: the editor holds them, so it starts again.
    return <TextBlock key={`${revision}:${device}:${settingsKey(node.attrs)}`} node={node} />
  }
  if (isPluginBlockType(node.type)) return <PluginBlockCanvas node={node} />

  switch (node.type) {
    case 'section': {
      const look = sectionPresentation(node.attrs, device)
      return (
        <section className={look.className} style={look.style as CSSProperties} dir={look.dir}>
          {look.background ? (
            <div className="of-section__media" aria-hidden="true">
              <img src={look.background.src} alt="" />
            </div>
          ) : null}
          <Container
            node={node}
            path={path}
            className="of-section__inner"
            strategy={verticalListSortingStrategy}
            empty="Drag elements here"
          />
        </section>
      )
    }
    case 'columns': {
      const look = columnsPresentation(node.attrs, device)
      return (
        <Container
          node={node}
          path={path}
          className={look.className}
          style={look.style as CSSProperties}
          strategy={horizontalListSortingStrategy}
          empty="No columns"
        />
      )
    }
    case 'column':
      return (
        <Container
          node={node}
          path={path}
          className="builder-column-inner"
          strategy={verticalListSortingStrategy}
          empty="Drag elements here"
        />
      )
    case 'buttons': {
      const look = buttonsPresentation(node.attrs, device)
      return (
        <Container
          node={node}
          path={path}
          className={look.className}
          style={look.style as CSSProperties}
          strategy={horizontalListSortingStrategy}
          empty="No buttons"
        />
      )
    }
    case 'gallery': {
      const look = galleryPresentation(node.attrs, device)
      return (
        <Container
          node={node}
          path={path}
          className={look.className}
          style={look.style as CSSProperties}
          strategy={rectSortingStrategy}
          empty="Add images in the settings"
        />
      )
    }
    // Tabs and accordion items all show at once here, open, so every one can be changed; the
    // site shows them one at a time.
    case 'tabs':
      return (
        <Container
          node={node}
          path={path}
          className="of-tabs builder-tabs"
          strategy={verticalListSortingStrategy}
          empty="No tabs"
        />
      )
    case 'tab':
      return (
        <div className="of-tabs__panel">
          <p className="of-tabs__label builder-item-label">{itemLabel(node, 'Tab')}</p>
          <Container
            node={node}
            path={path}
            className="builder-item-body"
            strategy={verticalListSortingStrategy}
            empty="Drag elements here"
          />
        </div>
      )
    case 'accordion':
      return (
        <Container
          node={node}
          path={path}
          className="of-accordion"
          strategy={verticalListSortingStrategy}
          empty="No items"
        />
      )
    case 'accordionItem':
      return (
        <div className="of-accordion__item">
          <p className="of-accordion__summary builder-item-label">{itemLabel(node, 'Details')}</p>
          <Container
            node={node}
            path={path}
            className="of-accordion__body builder-item-body"
            strategy={verticalListSortingStrategy}
            empty="Drag elements here"
          />
        </div>
      )
    case 'form':
      return (
        <div className="of-form builder-form">
          <Container
            node={node}
            path={path}
            className="builder-form__fields"
            strategy={verticalListSortingStrategy}
            empty="Add fields in the settings"
          />
          <div className="of-form__actions">
            <button
              type="button"
              className="of-button of-button--primary of-button--medium"
              tabIndex={-1}
            >
              {typeof node.attrs?.['submitLabel'] === 'string' && node.attrs['submitLabel'].trim()
                ? node.attrs['submitLabel']
                : 'Send'}
            </button>
          </div>
        </div>
      )
    case 'slider':
      return (
        <Container
          node={node}
          path={path}
          className="builder-slider"
          strategy={horizontalListSortingStrategy}
          empty="Add images in the settings"
        />
      )
    case 'savedSection':
      return <SavedSectionBlock node={node} />
    case 'socialLinks':
      if (socialLinksOf(node.attrs?.['links']).length === 0) {
        return <p className="builder-placeholder">Add links in the settings</p>
      }
      return <Rendered node={node} />
    case 'map':
      if (!mapPlaceOf(node.attrs)) {
        return <p className="builder-placeholder">Paste a place in the settings</p>
      }
      return <Rendered node={node} />
    case 'html': {
      const code = node.attrs?.['code']
      if (typeof code !== 'string' || code.trim() === '') {
        return <p className="builder-placeholder">Add code in the settings</p>
      }
      // The code itself, never run here: the site runs it in a frame of its own.
      return <Rendered node={node} />
    }
    case 'audio':
      if (!node.attrs?.['src']) {
        return <p className="builder-placeholder">Choose a sound in the settings</p>
      }
      return <Rendered node={node} />
    case 'image':
      if (!node.attrs?.['src']) {
        return (
          <button
            type="button"
            className="builder-placeholder"
            disabled={!editable}
            onClick={() =>
              chooseImage((attrs) =>
                change((doc) => {
                  const at = pathOf(doc, id)
                  if (!at) return doc
                  const current = nodeAt(doc, at) as AstNode
                  return replaceRange(doc, at, 1, [{ ...current, attrs }])
                }),
              )
            }
          >
            Choose an image
          </button>
        )
      }
      return <Rendered node={node} />
    case 'embed':
      if (!node.attrs?.['id']) {
        return (
          <p className="builder-placeholder">Paste a YouTube or Vimeo address in the settings</p>
        )
      }
      return <Rendered node={node} />
    case 'button':
      return <Rendered node={node} />
    default:
      return <Rendered node={node} />
  }
}

/** One block on the canvas: an outline to select it by, and a handle to drag it by. */
function Block({ node, path }: { node: AstNode; path: Path }) {
  const { selectedIds, select, editable, dropHint, device } = useBuilder()
  const id = idOf(node)
  const sortable = useSortable({ id, data: { type: node.type }, disabled: !editable })
  const hint = dropHint?.id === id ? (dropHint.after ? 'drop-after' : 'drop-before') : ''
  const selected = selectedIds.includes(id)
  // Shown faded rather than not at all, so it can still be picked and shown again.
  const hidden = isHiddenOn(designOf(node.attrs), device)
  const label = labelOf(node)
  const name = hidden ? `${label}, hidden on ${DEVICE_NAMES[device]}` : label
  // A column sits straight in its row, which lays columns out by their own class.
  const own = node.type === 'column' ? columnPresentation(node.attrs, device) : null
  const style = own?.style as CSSProperties | undefined
  const classes = [
    'builder-block',
    own?.className,
    selected ? 'is-selected' : '',
    hidden ? 'is-hidden-here' : '',
    sortable.isDragging ? 'is-dragging' : '',
    hint,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    // biome-ignore lint/a11y: a labelled group per block, for finding one's way round the page by reader.
    <div
      ref={sortable.setNodeRef}
      className={classes}
      style={style}
      data-type={node.type}
      data-label={hidden ? `${label} · hidden on ${DEVICE_NAMES[device]}` : label}
      // Focusable by clicking, so shortcuts such as Delete and copying reach the builder from here.
      tabIndex={-1}
      onClick={(event: MouseEvent) => {
        event.stopPropagation()
        select(id, { add: event.shiftKey || event.ctrlKey || event.metaKey })
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) select(id)
      }}
      role="group"
      aria-label={name}
      aria-current={selected ? 'true' : undefined}
    >
      {editable ? (
        <button
          type="button"
          className="builder-handle"
          aria-label={`Move ${label.toLowerCase()}`}
          title="Drag to move. Or press space, then the arrow keys."
          {...sortable.attributes}
          {...sortable.listeners}
          onClick={(event) => {
            event.stopPropagation()
            select(id, { add: event.shiftKey || event.ctrlKey || event.metaKey })
          }}
        >
          ⠿
        </button>
      ) : null}
      <Body node={node} path={path} />
    </div>
  )
}

/**
 * A container's children, each draggable, in a space of its own that takes drops even when empty.
 * While a text block holds the extra blocks typed after it, they show inside it, not twice.
 */
function Container({
  node,
  path,
  className,
  style,
  strategy,
  empty,
}: {
  node: AstNode | AstDoc
  path: Path
  className: string
  style?: CSSProperties
  strategy: SortingStrategy
  empty: string
}) {
  const { editing, editable } = useBuilder()
  const id = path.length === 0 ? 'doc' : idOf(node)
  const { setNodeRef, isOver } = useDroppable({ id: containerDropId(id), disabled: !editable })
  const children = node.content ?? []
  const hidden = new Set<number>()
  if (editing) {
    const at = children.findIndex((child) => idOf(child) === editing.id)
    for (let extra = 1; at >= 0 && extra < editing.count; extra += 1) hidden.add(at + extra)
  }
  const shown = children.filter((_, index) => !hidden.has(index))
  return (
    <SortableContext items={shown.map(idOf)} strategy={strategy}>
      <div
        ref={setNodeRef}
        className={`${className} builder-container${isOver ? ' is-over' : ''}`}
        style={style}
      >
        {children.map((child, index) =>
          hidden.has(index) ? null : (
            <Block key={idOf(child)} node={child} path={[...path, index]} />
          ),
        )}
        {children.length === 0 ? <p className="builder-empty">{empty}</p> : null}
      </div>
    </SortableContext>
  )
}

/** The page as it will look, at the width chosen above it. */
export function Canvas({ doc }: { doc: AstDoc }) {
  return (
    <Container
      node={doc}
      path={[]}
      className="builder-page"
      strategy={verticalListSortingStrategy}
      empty="Drag a section here to start"
    />
  )
}
