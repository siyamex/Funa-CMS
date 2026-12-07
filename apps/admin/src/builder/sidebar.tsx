import { useDraggable } from '@dnd-kit/core'
import { type AstDoc, type AstNode, designOf, isHiddenOn } from '@funa-cms/shared'
import {
  BadgeCheck,
  CalendarDays,
  ChartBar,
  ChevronsRight,
  Clapperboard,
  ClipboardList,
  Code2,
  Columns2,
  Columns3,
  Copyright,
  FileText,
  GalleryHorizontal,
  Hash,
  Heading,
  Heading1,
  Image,
  ImagePlus,
  Info,
  LayoutGrid,
  List,
  ListCollapse,
  ListTree,
  type LucideIcon,
  MapPin,
  Menu,
  Minus,
  MousePointerClick,
  MoveVertical,
  Music,
  Newspaper,
  PanelTop,
  Pilcrow,
  Quote,
  RectangleHorizontal,
  Search,
  Shapes,
  Share2,
  Smile,
  Star,
  Tags,
  Timer,
  Type,
} from 'lucide-react'
import { DEVICE_NAMES, excerptOf, labelOf, useBuilder } from './context'
import { type ElementKind, idOf, isContainer } from './model'
import { PluginPalette } from './plugin-blocks'

type PaletteEntry = { kind: ElementKind; label: string; hint: string }

/** What the palette offers, in groups, each in the order people reach for them. */
export const PALETTE_GROUPS: readonly { name: string; items: readonly PaletteEntry[] }[] = [
  {
    name: 'Layout',
    items: [
      { kind: 'section', label: 'Section', hint: 'A band across the page' },
      { kind: 'columns-2', label: 'Two columns', hint: 'Side by side, stacked on phones' },
      { kind: 'columns-3', label: 'Three columns', hint: 'Side by side, stacked on phones' },
      { kind: 'spacer', label: 'Space', hint: 'Room between things' },
      { kind: 'divider', label: 'Divider', hint: 'A line across' },
    ],
  },
  {
    name: 'Basic',
    items: [
      { kind: 'heading', label: 'Heading', hint: 'A title for what follows' },
      { kind: 'paragraph', label: 'Text', hint: 'A paragraph' },
      { kind: 'list', label: 'List', hint: 'Points, one per line' },
      { kind: 'quote', label: 'Quote', hint: 'Someone’s words' },
      { kind: 'buttons', label: 'Button', hint: 'A link that stands out' },
      { kind: 'icon', label: 'Icon', hint: 'A small picture' },
    ],
  },
  {
    name: 'Media',
    items: [
      { kind: 'image', label: 'Image', hint: 'From the media library' },
      { kind: 'gallery', label: 'Gallery', hint: 'Images in a grid' },
      { kind: 'slider', label: 'Slider', hint: 'Images one at a time' },
      { kind: 'video', label: 'Video', hint: 'From YouTube or Vimeo' },
      { kind: 'audio', label: 'Audio', hint: 'A sound or recording' },
      { kind: 'map', label: 'Map', hint: 'Where to find you' },
    ],
  },
  {
    name: 'Widgets',
    items: [
      { kind: 'icon-box', label: 'Icon box', hint: 'An icon, a title and a few words' },
      { kind: 'counter', label: 'Counter', hint: 'A number that counts up' },
      { kind: 'countdown', label: 'Countdown', hint: 'Time left until a date' },
      { kind: 'progress', label: 'Progress bar', hint: 'How far along, as a bar' },
      { kind: 'rating', label: 'Star rating', hint: 'Stars out of five' },
      { kind: 'notice', label: 'Notice', hint: 'A message that stands out' },
      { kind: 'tabs', label: 'Tabs', hint: 'Content in tabs' },
      { kind: 'accordion', label: 'Accordion', hint: 'Questions that open' },
      { kind: 'social', label: 'Social links', hint: 'Your other places' },
    ],
  },
  {
    name: 'Forms',
    items: [
      { kind: 'form', label: 'Form', hint: 'Questions people answer' },
      { kind: 'search', label: 'Search box', hint: 'Search the site' },
    ],
  },
]

/** Every content element, as one list. */
export const PALETTE: readonly PaletteEntry[] = PALETTE_GROUPS.flatMap((group) => group.items)

/** Each element's picture in the palette. */
export const ICONS: Partial<Record<ElementKind, LucideIcon>> = {
  section: RectangleHorizontal,
  'columns-2': Columns2,
  'columns-3': Columns3,
  spacer: MoveVertical,
  divider: Minus,
  heading: Heading,
  paragraph: Pilcrow,
  list: List,
  quote: Quote,
  buttons: MousePointerClick,
  icon: Smile,
  image: Image,
  gallery: LayoutGrid,
  slider: GalleryHorizontal,
  video: Clapperboard,
  audio: Music,
  map: MapPin,
  'icon-box': BadgeCheck,
  counter: Hash,
  progress: ChartBar,
  countdown: Timer,
  rating: Star,
  notice: Info,
  tabs: PanelTop,
  accordion: ListCollapse,
  social: Share2,
  form: ClipboardList,
  search: Search,
  html: Code2,
  'post-title': Heading1,
  'post-meta': CalendarDays,
  'post-image': ImagePlus,
  'post-content': FileText,
  'post-terms': Tags,
  toc: ListTree,
  share: Share2,
  'related-posts': Newspaper,
  'archive-title': Heading1,
  'post-grid': LayoutGrid,
  pagination: ChevronsRight,
  'site-title': Type,
  menu: Menu,
  copyright: Copyright,
  'recent-posts': Newspaper,
}

export const CODE_PALETTE: readonly { kind: ElementKind; label: string; hint: string }[] = [
  { kind: 'html', label: 'HTML', hint: 'Code of your own' },
]

/** For a blog post's template: what it shows of the post. */
export const POST_PALETTE: readonly { kind: ElementKind; label: string; hint: string }[] = [
  { kind: 'post-title', label: 'Title', hint: 'The post’s title' },
  { kind: 'post-meta', label: 'Details', hint: 'Date, author, reading time' },
  { kind: 'post-image', label: 'Featured image', hint: 'The post’s picture' },
  { kind: 'post-content', label: 'Content', hint: 'What the post says' },
  { kind: 'post-terms', label: 'Categories and tags', hint: 'Links to them' },
  { kind: 'toc', label: 'Table of contents', hint: 'Links to its headings' },
  { kind: 'share', label: 'Share links', hint: 'Share on other sites' },
  { kind: 'related-posts', label: 'Related posts', hint: 'Like this one' },
]

/** For a list template: what it shows of the list. */
export const LIST_PALETTE: readonly { kind: ElementKind; label: string; hint: string }[] = [
  { kind: 'archive-title', label: 'List title', hint: 'Category, author or search' },
  { kind: 'post-grid', label: 'The posts', hint: 'As cards or a list' },
  { kind: 'pagination', label: 'Page links', hint: 'Newer and older' },
]

/** For a header or footer: what it shows of the site itself. */
export const SITE_PALETTE: readonly { kind: ElementKind; label: string; hint: string }[] = [
  { kind: 'site-title', label: 'Site title', hint: 'Links to the home page' },
  { kind: 'menu', label: 'Menu', hint: 'One of the site’s menus' },
  { kind: 'copyright', label: 'Copyright', hint: '© this year and the site' },
  { kind: 'recent-posts', label: 'Recent posts', hint: 'The latest few' },
]

export const paletteDragId = (kind: ElementKind) => `new:${kind}`

function PaletteItem({
  kind,
  label,
  hint,
  onAdd,
}: {
  kind: ElementKind
  label: string
  hint: string
  onAdd: (kind: ElementKind) => void
}) {
  const { editable } = useBuilder()
  const draggable = useDraggable({ id: paletteDragId(kind), data: { kind }, disabled: !editable })
  const Icon = ICONS[kind] ?? Shapes
  return (
    <button
      ref={draggable.setNodeRef}
      type="button"
      className="builder-palette-item"
      title={`${hint}. Drag onto the page, or click to add after what’s selected.`}
      disabled={!editable}
      {...draggable.attributes}
      {...draggable.listeners}
      // Clicking adds; dragging moves at least a few pixels first, so the two never mix.
      onClick={() => onAdd(kind)}
    >
      <Icon size={20} strokeWidth={1.75} aria-hidden="true" className="opacity-75" />
      <span className="font-medium leading-tight">{label}</span>
      <span className="sr-only">{hint}</span>
    </button>
  )
}

export function Palette({ onAdd }: { onAdd: (kind: ElementKind) => void }) {
  const { site, template, canWriteCode } = useBuilder()
  const group = template === 'single' ? POST_PALETTE : template === 'archive' ? LIST_PALETTE : null
  return (
    <section aria-label="Elements" className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">Elements</h2>
      {group ? (
        <>
          <h3 className="text-xs font-medium opacity-70">
            {template === 'single' ? 'The post' : 'The list'}
          </h3>
          <div className="grid grid-cols-3 gap-1.5">
            {group.map((item) => (
              <PaletteItem key={item.kind} {...item} onAdd={onAdd} />
            ))}
          </div>
        </>
      ) : null}
      {site ? (
        <>
          <h3 className="text-xs font-medium opacity-70">The site</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {SITE_PALETTE.map((item) => (
              <PaletteItem key={item.kind} {...item} onAdd={onAdd} />
            ))}
          </div>
        </>
      ) : null}
      {PALETTE_GROUPS.map((each) => (
        <div key={each.name} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium opacity-70">{each.name}</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {each.items.map((item) => (
              <PaletteItem key={item.kind} {...item} onAdd={onAdd} />
            ))}
          </div>
        </div>
      ))}
      {canWriteCode ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium opacity-70">Code</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {CODE_PALETTE.map((item) => (
              <PaletteItem key={item.kind} {...item} onAdd={onAdd} />
            ))}
          </div>
        </div>
      ) : null}
      <PluginPalette />
    </section>
  )
}

function OutlineItems({ nodes, depth }: { nodes: readonly AstNode[]; depth: number }) {
  const { selectedIds, select, device } = useBuilder()
  return (
    <ul className={depth > 0 ? 'ms-3 border-s border-base-300 ps-1' : ''}>
      {nodes.map((node) => {
        const id = idOf(node)
        const excerpt = excerptOf(node)
        const nested = isContainer(node.type)
        const selected = selectedIds.includes(id)
        const hidden = isHiddenOn(designOf(node.attrs), device)
        const name = excerpt ? `${labelOf(node)}: ${excerpt}` : labelOf(node)
        return (
          <li key={id}>
            <button
              type="button"
              className={`builder-outline-item${selected ? ' is-selected' : ''}${hidden ? ' is-hidden-here' : ''}`}
              aria-label={hidden ? `${name} (hidden on ${DEVICE_NAMES[device]})` : name}
              aria-pressed={selected}
              title="Click to pick. Shift- or Ctrl-click to pick more than one."
              onClick={(event) =>
                select(id, { add: event.shiftKey || event.ctrlKey || event.metaKey })
              }
            >
              <span>{labelOf(node)}</span>
              {excerpt ? <span className="truncate opacity-60">{excerpt}</span> : null}
              {hidden ? (
                <span className="ms-auto shrink-0 text-xs opacity-60" aria-hidden="true">
                  hidden
                </span>
              ) : null}
            </button>
            {nested && node.content && node.content.length > 0 ? (
              <OutlineItems nodes={node.content} depth={depth + 1} />
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** Every block on the page as a list, for picking one that's hard to click, or by keyboard. */
export function Outline({ doc }: { doc: AstDoc }) {
  return (
    <nav aria-label="Page outline" className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">Outline</h2>
      {doc.content.length === 0 ? (
        <p className="text-xs opacity-60">The page is empty.</p>
      ) : (
        <OutlineItems nodes={doc.content} depth={0} />
      )}
    </nav>
  )
}
