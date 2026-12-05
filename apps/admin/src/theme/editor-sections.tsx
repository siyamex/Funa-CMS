import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ThemeSummary } from '@funa-cms/core-sdk'
import {
  type HomeSection,
  homeSectionSchema,
  isSectionType,
  MAX_HOME_SECTIONS,
  MAX_SECTION_TEXT,
  type SectionType,
  sectionLinkSchema,
  sectionOf,
  sectionTypeInfo,
  type ThemeLayout,
  themeLayoutOf,
  themeLayoutSchema,
} from '@funa-cms/shared'
import {
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FileText,
  GripVertical,
  type LucideIcon,
  Megaphone,
  Newspaper,
  PanelBottom,
  PanelTop,
  Plus,
  Sparkles,
  Star,
  Tags,
  Trash2,
} from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { Field } from '../components/form'

/** The icon beside each kind of section, in the list and the menu to add one. */
export const SECTION_ICONS: Record<SectionType, LucideIcon> = {
  intro: Sparkles,
  featured: Star,
  latest: Newspaper,
  topics: Tags,
  cta: Megaphone,
  text: AlignLeft,
}

/** The parts of every page, besides the home page's sections, that the editor can select. */
export const PAGE_PARTS = {
  header: { label: 'Header', icon: PanelTop },
  footer: { label: 'Footer', icon: PanelBottom },
  post: { label: 'Post pages', icon: FileText },
} as const satisfies Record<string, { label: string; icon: LucideIcon }>
export type PagePart = keyof typeof PAGE_PARTS

export const isPagePart = (id: string): id is PagePart => Object.hasOwn(PAGE_PARTS, id)

/** What a section is called in the list: its own heading or title, or the kind of section it is. */
export function sectionName(section: HomeSection): string {
  const settings = section.settings as { title?: string; heading?: string }
  return settings.title || settings.heading || sectionTypeInfo[section.type].label
}

/**
 * The layout as it's being edited. What's stored is read leniently, but a section being filled in
 * keeps what's typed, such as a link half written, rather than dropping out until it would save.
 */
export function editingLayoutOf(options: Record<string, unknown>): ThemeLayout {
  const read = themeLayoutOf(options)
  const raw = (options['layout'] as { home?: unknown } | null | undefined)?.home
  if (!Array.isArray(raw)) return read
  const home = raw.flatMap((each): HomeSection[] => {
    const draft = each as { id?: unknown; type?: unknown; settings?: unknown } | null
    const parsed = homeSectionSchema.safeParse(each)
    // Text as typed, spaces and all: it's tidied when saved.
    if (parsed.success) {
      return [
        {
          ...parsed.data,
          settings: { ...parsed.data.settings, ...(draft?.settings as object) },
        } as HomeSection,
      ]
    }
    return draft &&
      typeof draft.id === 'string' &&
      isSectionType(draft.type) &&
      typeof draft.settings === 'object' &&
      draft.settings !== null
      ? [draft as HomeSection]
      : []
  })
  return { ...read, home }
}

/** Whether the layout being edited would save: every section's settings as they must be. */
export const layoutSaves = (options: Record<string, unknown>): boolean =>
  options['layout'] === undefined || themeLayoutSchema.safeParse(options['layout']).success

/** The home page's sections as the site has them, or the theme's own until it changes them. */
export const homeOf = (layout: ThemeLayout, theme: ThemeSummary | undefined): HomeSection[] =>
  layout.home ?? theme?.sections?.defaults ?? []

/** A short id for a new section, unused on the page so far. */
function newId(type: SectionType, taken: readonly HomeSection[]): string {
  const ids = new Set(taken.map((section) => section.id))
  if (!ids.has(type)) return type
  for (let n = 2; ; n++) if (!ids.has(`${type}-${n}`)) return `${type}-${n}`
}

interface SectionsTabProps {
  theme: ThemeSummary | undefined
  layout: ThemeLayout
  /** A change to the layout. Changes sharing a `group` within a moment are one step to undo. */
  onLayout: (next: ThemeLayout, group?: string) => void
  selected: string | null
  onSelect: (id: string | null) => void
  siteTagline: string
  /** The site's own parts, built in the page builder and published, which stand in for the theme's. */
  built: ReadonlySet<string>
  onOpenBuilder: () => void
}

/** The page builder's part that stands in for each of the theme's. */
const BUILT_SLUG: Record<PagePart, string> = { header: 'header', footer: 'footer', post: 'single' }

/**
 * The page as a list: the header, the home page's sections, the footer and post pages. Sections are
 * dragged into order by their handle (or moved with the keyboard), hidden, duplicated, removed and
 * added; selecting any item opens its settings in place of the list.
 */
export function SectionsTab({
  theme,
  layout,
  onLayout,
  selected,
  onSelect,
  siteTagline,
  built,
  onOpenBuilder,
}: SectionsTabProps) {
  const isBuilt = (part: PagePart) => built.has(BUILT_SLUG[part])
  const home = homeOf(layout, theme)
  const supports = theme?.sections?.supports ?? []
  const setHome = (next: HomeSection[], group?: string) =>
    onLayout({ ...layout, home: next }, group)
  const chosen = selected ? home.find((section) => section.id === selected) : undefined

  if (selected && isPagePart(selected)) {
    return (
      <PartSettings
        part={selected}
        layout={layout}
        onLayout={onLayout}
        onBack={() => onSelect(null)}
        built={isBuilt(selected)}
        onOpenBuilder={onOpenBuilder}
      />
    )
  }
  if (chosen) {
    return (
      <SectionSettings
        section={chosen}
        siteTagline={siteTagline}
        onBack={() => onSelect(null)}
        onChange={(next, group) =>
          setHome(
            home.map((section) => (section.id === chosen.id ? next : section)),
            group,
          )
        }
        onDuplicate={
          sectionTypeInfo[chosen.type].single || home.length >= MAX_HOME_SECTIONS
            ? undefined
            : () => {
                const copy = { ...chosen, id: newId(chosen.type, home) } as HomeSection
                const at = home.findIndex((section) => section.id === chosen.id)
                setHome([...home.slice(0, at + 1), copy, ...home.slice(at + 1)])
                onSelect(copy.id)
              }
        }
        onRemove={
          sectionTypeInfo[chosen.type].required
            ? undefined
            : () => {
                setHome(home.filter((section) => section.id !== chosen.id))
                onSelect(null)
              }
        }
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <PartRow part="header" built={isBuilt('header')} onSelect={onSelect} />
      <section aria-labelledby="home-sections-title" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between px-1">
          <h3
            id="home-sections-title"
            className="text-xs font-semibold tracking-wide uppercase opacity-60"
          >
            Home page
          </h3>
          <span className="text-xs opacity-50">Drag to reorder</span>
        </div>
        {supports.length === 0 ? (
          <p className="rounded-xl bg-base-200/70 p-4 text-sm opacity-80">
            This theme lays out its home page itself, so it has no sections to arrange. Its colours,
            fonts and layout are under Styles.
          </p>
        ) : (
          <>
            <SortableSections
              home={home}
              onReorder={(next) => setHome(next)}
              onSelect={onSelect}
              onToggle={(id) =>
                setHome(
                  home.map((section) =>
                    section.id === id ? { ...section, hidden: !section.hidden } : section,
                  ),
                )
              }
            />
            <AddSection
              supports={supports}
              home={home}
              onAdd={(type) => {
                const added = sectionOf(type, newId(type, home))
                // New sections go above the posts, where most pages want a welcome or a note.
                const latest = home.findIndex((section) => section.type === 'latest')
                const at = latest === -1 ? home.length : latest
                setHome([...home.slice(0, at), added, ...home.slice(at)])
                onSelect(added.id)
              }}
            />
            {layout.home ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs self-start"
                onClick={() => {
                  const { home: _, ...rest } = layout
                  onLayout(rest as ThemeLayout)
                  onSelect(null)
                }}
              >
                Use the theme’s own arrangement
              </button>
            ) : null}
          </>
        )}
      </section>
      <div className="flex flex-col gap-2">
        <PartRow part="footer" built={isBuilt('footer')} onSelect={onSelect} />
        <PartRow part="post" built={isBuilt('post')} onSelect={onSelect} />
      </div>
    </div>
  )
}

function PartRow({
  part,
  built,
  onSelect,
}: {
  part: PagePart
  built: boolean
  onSelect: (id: string) => void
}) {
  const { label, icon: Icon } = PAGE_PARTS[part]
  return (
    <button
      type="button"
      onClick={() => onSelect(part)}
      className="group flex items-center gap-3 rounded-xl border border-base-content/10 bg-base-100 px-3 py-2.5 text-start text-sm font-medium transition-colors hover:border-primary/40 hover:bg-primary/5"
    >
      <span className="grid size-8 place-items-center rounded-lg bg-base-200 text-base-content/70 group-hover:text-primary">
        <Icon size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {built ? (
          <span className="block truncate text-xs font-normal opacity-60">
            Your own, from the builder
          </span>
        ) : null}
      </span>
      <ChevronRight size={16} aria-hidden="true" className="opacity-40 rtl:-scale-x-100" />
    </button>
  )
}

function SortableSections({
  home,
  onReorder,
  onSelect,
  onToggle,
}: {
  home: HomeSection[]
  onReorder: (next: HomeSection[]) => void
  onSelect: (id: string) => void
  onToggle: (id: string) => void
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const move = (from: number, to: number) => {
    if (to < 0 || to >= home.length) return
    onReorder(arrayMove(home, from, to))
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = home.findIndex((section) => section.id === active.id)
    const to = home.findIndex((section) => section.id === over.id)
    if (from !== -1 && to !== -1) move(from, to)
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            'To pick up a section, press space or enter. Use the arrow keys to move it, space or enter to drop it, or escape to cancel.',
        },
      }}
    >
      <SortableContext
        items={home.map((section) => section.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul className="flex flex-col gap-1.5" aria-label="Home page sections">
          {home.map((section, index) => (
            <SortableRow
              key={section.id}
              section={section}
              first={index === 0}
              last={index === home.length - 1}
              onSelect={() => onSelect(section.id)}
              onToggle={() => onToggle(section.id)}
              onUp={() => move(index, index - 1)}
              onDown={() => move(index, index + 1)}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({
  section,
  first,
  last,
  onSelect,
  onToggle,
  onUp,
  onDown,
}: {
  section: HomeSection
  first: boolean
  last: boolean
  onSelect: () => void
  onToggle: () => void
  onUp: () => void
  onDown: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: section.id })
  const Icon = SECTION_ICONS[section.type]
  const name = sectionName(section)
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group flex items-center gap-1 rounded-xl border bg-base-100 pe-1 transition-shadow ${
        isDragging
          ? 'z-10 border-primary shadow-[var(--of-shadow-lift)]'
          : 'border-base-content/10 hover:border-primary/40'
      } ${section.hidden ? 'opacity-55' : ''}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="grid h-11 w-7 shrink-0 cursor-grab touch-none place-items-center text-base-content/40 hover:text-base-content active:cursor-grabbing"
        aria-label={`Move ${name}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-start"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/8 text-primary">
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{name}</span>
          {!homeSectionSchema.safeParse(section).success ? (
            <span className="block truncate text-xs text-error">Needs fixing</span>
          ) : name !== sectionTypeInfo[section.type].label ? (
            <span className="block truncate text-xs opacity-55">
              {sectionTypeInfo[section.type].label}
            </span>
          ) : null}
        </span>
      </button>
      {/* For keyboards and screen readers, as well as dragging. */}
      <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-square"
          aria-label={`Move ${name} up`}
          disabled={first}
          onClick={onUp}
        >
          <ArrowUp size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-square"
          aria-label={`Move ${name} down`}
          disabled={last}
          onClick={onDown}
        >
          <ArrowDown size={13} aria-hidden="true" />
        </button>
      </span>
      {sectionTypeInfo[section.type].required ? (
        // Always on the page, so there's nothing to hide; the space keeps the rows lined up.
        <span className="size-6 shrink-0" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-square"
          aria-label={section.hidden ? `Show ${name}` : `Hide ${name}`}
          aria-pressed={section.hidden}
          title={section.hidden ? 'Hidden: show it' : 'Hide it'}
          onClick={onToggle}
        >
          {section.hidden ? (
            <EyeOff size={14} aria-hidden="true" />
          ) : (
            <Eye size={14} aria-hidden="true" />
          )}
        </button>
      )}
    </li>
  )
}

function AddSection({
  supports,
  home,
  onAdd,
}: {
  supports: readonly SectionType[]
  home: HomeSection[]
  onAdd: (type: SectionType) => void
}) {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const full = home.length >= MAX_HOME_SECTIONS
  const available = supports.filter(
    (type) => !(sectionTypeInfo[type].single && home.some((section) => section.type === type)),
  )
  if (!open) {
    return (
      <button
        type="button"
        className="btn btn-sm btn-outline border-dashed"
        disabled={full || available.length === 0}
        title={full ? `A page holds up to ${MAX_HOME_SECTIONS} sections` : undefined}
        onClick={() => setOpen(true)}
      >
        <Plus size={15} aria-hidden="true" />
        Add section
      </button>
    )
  }
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-xl border border-primary/30 bg-primary/5 p-2"
    >
      <div className="flex items-center justify-between px-1 pb-1.5">
        <p id={titleId} className="text-xs font-semibold">
          Add a section
        </p>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <ul className="flex flex-col gap-1">
        {available.map((type) => {
          const Icon = SECTION_ICONS[type]
          return (
            <li key={type}>
              <button
                type="button"
                className="flex w-full items-start gap-2.5 rounded-lg bg-base-100 p-2.5 text-start hover:bg-base-200"
                onClick={() => {
                  setOpen(false)
                  onAdd(type)
                }}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon size={15} aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-medium">{sectionTypeInfo[type].label}</span>
                  <span className="block text-xs opacity-65">
                    {sectionTypeInfo[type].description}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The heading every settings view shares: back to the list, and what's being edited. */
function SettingsHead({
  icon: Icon,
  title,
  kind,
  onBack,
}: {
  icon: LucideIcon
  title: string
  kind?: string
  onBack: () => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className="btn btn-ghost btn-sm self-start" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" className="rtl:-scale-x-100" />
        All sections
      </button>
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{title}</h3>
          {kind ? <p className="text-xs opacity-60">{kind}</p> : null}
        </div>
      </div>
    </div>
  )
}

function TextArea({
  label,
  hint,
  value,
  onChange,
  max = MAX_SECTION_TEXT,
}: {
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
  max?: number
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        className="textarea w-full"
        rows={4}
        maxLength={max}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="flex justify-between gap-2 text-xs opacity-60">
        <span>{hint}</span>
        <span>
          {value.length}/{max}
        </span>
      </p>
    </div>
  )
}

function SectionSettings({
  section,
  siteTagline,
  onBack,
  onChange,
  onDuplicate,
  onRemove,
}: {
  section: HomeSection
  siteTagline: string
  onBack: () => void
  onChange: (next: HomeSection, group?: string) => void
  onDuplicate: (() => void) | undefined
  onRemove: (() => void) | undefined
}) {
  const info = sectionTypeInfo[section.type]
  const settings = section.settings as Record<string, unknown>
  const text = (key: string) => (typeof settings[key] === 'string' ? (settings[key] as string) : '')
  const set = (key: string, value: unknown) =>
    onChange(
      { ...section, settings: { ...settings, [key]: value } } as HomeSection,
      `${section.id}.${key}`,
    )
  const field = (
    key: string,
    label: string,
    max: number,
    extra: Partial<Parameters<typeof Field>[0]> = {},
  ) => (
    <Field
      label={label}
      value={text(key)}
      maxLength={max}
      onChange={(event) => set(key, event.target.value)}
      {...extra}
    />
  )
  const linkOk = sectionLinkSchema.safeParse(text('buttonUrl')).success
  const button = (
    <>
      {field('buttonLabel', 'Button text', 40)}
      {field('buttonUrl', 'Button link', 2048, {
        placeholder: '/contact',
        hint: linkOk ? 'A page such as /contact, or a web address.' : undefined,
        error: linkOk
          ? undefined
          : 'Use a path such as /contact, a web address starting with https://, or a mailto: address.',
        inputMode: 'url',
      })}
    </>
  )
  return (
    <div className="flex flex-col gap-5">
      <SettingsHead
        icon={SECTION_ICONS[section.type]}
        title={sectionName(section)}
        kind={info.label}
        onBack={onBack}
      />
      <p className="text-sm opacity-70">{info.description}</p>
      {section.type === 'intro' ? (
        <>
          {field('heading', 'Heading', 120, {
            placeholder: siteTagline || 'Your site’s tagline',
            hint: 'Left empty, the site’s tagline is used.',
          })}
          <TextArea label="Text" value={text('text')} onChange={(value) => set('text', value)} />
          {button}
        </>
      ) : null}
      {section.type === 'featured' ? (
        <>
          {field('title', 'Title', 80, { placeholder: 'Featured' })}
          <PostsBeside value={section.settings.count} onChange={(count) => set('count', count)} />
        </>
      ) : null}
      {section.type === 'latest' || section.type === 'topics'
        ? field('title', 'Title', 80, {
            placeholder: section.type === 'latest' ? 'Latest posts' : 'Browse topics',
          })
        : null}
      {section.type === 'cta' ? (
        <>
          {field('heading', 'Heading', 120, { placeholder: 'Let’s work together' })}
          <TextArea label="Text" value={text('text')} onChange={(value) => set('text', value)} />
          {button}
          <p className="text-xs opacity-60">
            Without a link, the button goes to your Contact page.
          </p>
        </>
      ) : null}
      {section.type === 'text' ? (
        <>
          {field('heading', 'Heading', 120)}
          <TextArea
            label="Text"
            hint="Leave a blank line between paragraphs."
            value={text('text')}
            onChange={(value) => set('text', value)}
          />
        </>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-base-content/10 pt-4">
        {info.required ? null : (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onChange({ ...section, hidden: !section.hidden })}
          >
            {section.hidden ? (
              <Eye size={14} aria-hidden="true" />
            ) : (
              <EyeOff size={14} aria-hidden="true" />
            )}
            {section.hidden ? 'Show it' : 'Hide it'}
          </button>
        )}
        {onDuplicate ? (
          <button type="button" className="btn btn-sm" onClick={onDuplicate}>
            <Copy size={14} aria-hidden="true" />
            Duplicate
          </button>
        ) : null}
        {onRemove ? (
          <button type="button" className="btn btn-ghost btn-sm text-error" onClick={onRemove}>
            <Trash2 size={14} aria-hidden="true" />
            Remove
          </button>
        ) : (
          <p className="self-center text-xs opacity-60">
            {info.required ? 'Always on the page: it lists every post, page by page.' : null}
          </p>
        )}
      </div>
    </div>
  )
}

function PostsBeside({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId()
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend id={id} className="text-sm font-medium">
        Posts beside the newest one
      </legend>
      <div className="join">
        {[0, 1, 2, 3, 4].map((count) => (
          <button
            key={count}
            type="button"
            className={`btn btn-sm join-item ${value === count ? 'btn-primary' : ''}`}
            aria-pressed={value === count}
            onClick={() => onChange(count)}
          >
            {count === 0 ? 'None' : count}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

const PART_SWITCHES: Record<PagePart, { key: string; label: string; hint: string }[]> = {
  header: [
    { key: 'sticky', label: 'Stay at the top as the page scrolls', hint: 'A sticky header.' },
    {
      key: 'search',
      label: 'Search',
      hint: 'A search button, and a search box in the phone menu.',
    },
    {
      key: 'tagline',
      label: 'Tagline',
      hint: 'The line about the site, where the theme shows it.',
    },
    {
      key: 'button',
      label: 'Contact button',
      hint: 'Themes with one link it to your Contact page.',
    },
  ],
  footer: [
    { key: 'about', label: 'About the site', hint: 'The logo, tagline and social links.' },
    { key: 'recent', label: 'Latest posts', hint: 'A few of the newest, with small covers.' },
    { key: 'topics', label: 'Topics', hint: 'The categories with the most posts.' },
    { key: 'menu', label: 'Footer menu', hint: 'The links in the footer menu.' },
    {
      key: 'invite',
      label: 'Invitation to get in touch',
      hint: 'A band above the footer, in themes that have one.',
    },
  ],
  post: [
    {
      key: 'readingBar',
      label: 'Reading bar',
      hint: 'A thin bar at the top that fills as the post is read.',
    },
    {
      key: 'share',
      label: 'Share buttons',
      hint: 'To share on X, Facebook, LinkedIn, WhatsApp or email.',
    },
    {
      key: 'authorBox',
      label: 'About the author',
      hint: 'Who wrote it, with a link to their other posts.',
    },
    {
      key: 'postNav',
      label: 'Previous and next',
      hint: 'The posts published just before and after.',
    },
    { key: 'related', label: 'Related posts', hint: 'Posts in the same categories or tags.' },
  ],
}

function PartSettings({
  part,
  layout,
  onLayout,
  onBack,
  built,
  onOpenBuilder,
}: {
  part: PagePart
  layout: ThemeLayout
  onLayout: (next: ThemeLayout) => void
  onBack: () => void
  built: boolean
  onOpenBuilder: () => void
}) {
  const values = layout[part] as Record<string, boolean>
  return (
    <div className="flex flex-col gap-5">
      <SettingsHead icon={PAGE_PARTS[part].icon} title={PAGE_PARTS[part].label} onBack={onBack} />
      <p className="text-sm opacity-70">
        {part === 'post'
          ? 'What every post shows around its words. Pages show none of these.'
          : 'What it shows. Each theme lays these out its own way.'}
      </p>
      {built ? (
        <div role="status" className="flex flex-col gap-2 rounded-xl bg-info/10 p-3 text-sm">
          <p>
            Your site uses a {part === 'post' ? 'post page' : part} of its own, built in the page
            builder, so these choices apply only if it goes back to the theme’s.
          </p>
          <button type="button" className="btn btn-sm self-start" onClick={onOpenBuilder}>
            Open the builder
          </button>
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-base-content/8">
        {PART_SWITCHES[part].map((each) => (
          <li key={each.key}>
            <label className="flex cursor-pointer items-start justify-between gap-3 py-3">
              <span>
                <span className="block text-sm font-medium">{each.label}</span>
                <span className="block text-xs opacity-60">{each.hint}</span>
              </span>
              <input
                type="checkbox"
                className="toggle toggle-primary toggle-sm mt-0.5"
                checked={values[each.key] !== false}
                onChange={(event) =>
                  onLayout({ ...layout, [part]: { ...values, [each.key]: event.target.checked } })
                }
              />
            </label>
          </li>
        ))}
      </ul>
      {part !== 'post' ? <PartNote part={part} /> : null}
    </div>
  )
}

function PartNote({ part }: { part: 'header' | 'footer' }): ReactNode {
  return (
    <p className="rounded-xl bg-base-200/70 p-3 text-xs opacity-80">
      The {part === 'header' ? 'logo, name and social links' : 'logo, tagline and social links'} are
      under Settings, and the links come from the site’s menus. To design a {part} of your own,
      block by block, see Settings › Header & footer builder.
    </p>
  )
}
