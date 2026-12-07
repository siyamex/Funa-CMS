import { iconSvg } from '@funa-cms/core-sdk/icons'
import {
  ANCHOR,
  type Animation,
  type AstDoc,
  type AstNode,
  animations,
  choiceKinds,
  countdownOf,
  counterOf,
  DEFAULT_HTML_HEIGHT,
  DEFAULT_MENU,
  type Device,
  designOf,
  devices,
  embedFromUrl,
  type FormFieldKind,
  HEX_COLOR,
  type HoverEffect,
  hoverEffects,
  iconBoxOf,
  iconNames,
  isHiddenOn,
  isPluginBlockType,
  isSafeUrl,
  isSocialUrl,
  MAX_ACCORDION_ITEMS,
  MAX_AFFIX,
  MAX_COPYRIGHT_TEXT,
  MAX_COUNTER,
  MAX_FIELD_HELP,
  MAX_FIELD_LABEL,
  MAX_FIELD_OPTIONS,
  MAX_FORM_FIELDS,
  MAX_FORM_NAME,
  MAX_GALLERY_COLUMNS,
  MAX_HTML_CODE,
  MAX_HTML_HEIGHT,
  MAX_ITEM_LABEL,
  MAX_MAP_ZOOM,
  MAX_OVERLAY,
  MAX_POST_LIST_COLUMNS,
  MAX_SLIDES,
  MAX_SOCIAL_LINKS,
  MAX_SUCCESS_MESSAGE,
  MAX_TABS,
  MAX_WIDGET_LABEL,
  MAX_WIDGET_TEXT,
  MIN_HTML_HEIGHT,
  MIN_MAP_ZOOM,
  mapPlaceOf,
  momentFromField,
  momentToField,
  noticeOf,
  noticeTones,
  parseMapPlace,
  progressOf,
  ratingOf,
  type ShareNetwork,
  type SocialNetwork,
  shareNetworks,
  socialNetworks,
  withAnimation,
  withHidden,
  withHover,
} from '@funa-cms/shared'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { MediaPicker } from '../media/media-picker'
import { DEVICE_NAMES, labelOf, useBuilder } from './context'
import {
  createElement,
  idOf,
  insertAt,
  newAccordionItem,
  newField,
  newTab,
  nodeAt,
  nudge,
  outermostPaths,
  type Path,
  pathOf,
  setAttrs,
  setColumnCount,
  setColumnWidths,
} from './model'
import { PluginBlockSettings } from './plugin-blocks'
import { SaveAsSection, SavedSectionSettings } from './saved-sections'
import { StylePanel } from './style-panel'

/** A set of choices shown as a row of toggle buttons, one pressed. */
function Choices<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | undefined
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-xs font-medium">{label}</legend>
      <div className="join flex-wrap">
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            className={`btn btn-xs join-item ${value === option.value ? 'btn-primary' : ''}`}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** A text setting that's saved when it's valid, and says what's wrong when it isn't. */
function TextSetting({
  label,
  value,
  placeholder,
  hint,
  check,
  onChange,
}: {
  label: string
  value: string
  placeholder?: string
  hint?: string
  /** A message when the text can't be used, or null. */
  check?: (value: string) => string | null
  onChange: (value: string) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <input
        id={id}
        className={`input input-sm w-full ${problem ? 'input-error' : ''}`}
        value={draft}
        placeholder={placeholder}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || hint ? `${id}-note` : undefined}
        onChange={(event) => {
          const next = event.target.value
          setDraft(next)
          const issue = check?.(next.trim()) ?? null
          setProblem(issue)
          if (!issue) onChange(next.trim())
        }}
      />
      {problem || hint ? (
        <p id={`${id}-note`} className={`text-xs ${problem ? 'text-error' : 'opacity-60'}`}>
          {problem ?? hint}
        </p>
      ) : null}
    </div>
  )
}

const ALIGN = [
  { value: 'start', label: 'Start' },
  { value: 'center', label: 'Centre' },
  { value: 'end', label: 'End' },
] as const

const SIZES = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
] as const

const str = (attrs: AstNode['attrs'], key: string) =>
  typeof attrs?.[key] === 'string' ? (attrs[key] as string) : undefined
const num = (attrs: AstNode['attrs'], key: string) =>
  typeof attrs?.[key] === 'number' ? (attrs[key] as number) : undefined

/** Changes the one element's own settings, as one step to undo for quick changes in a row. */
function useSet(node: AstNode) {
  const { change } = useBuilder()
  const id = idOf(node)
  return (changes: Record<string, unknown>) =>
    change((doc) => {
      const at = pathOf(doc, id)
      return at ? setAttrs(doc, at, changes) : doc
    }, `attrs:${id}`)
}

/** A section's own background and spacing, at the top of its Style tab. These are every device's. */
function SectionLook({ node }: { node: AstNode }) {
  const { chooseImage } = useBuilder()
  const set = useSet(node)
  const id = idOf(node)
  const { attrs } = node
  const background = str(attrs, 'background')
  const image = str(attrs, 'backgroundSrc')
  const kind = image
    ? 'image'
    : background && HEX_COLOR.test(background)
      ? 'custom'
      : (background ?? 'none')
  return (
    <div className="flex flex-col gap-3">
      <Choices
        label="Space above and below"
        value={str(attrs, 'padding') ?? 'medium'}
        options={[
          { value: 'none', label: 'None' },
          { value: 'small', label: 'S' },
          { value: 'medium', label: 'M' },
          { value: 'large', label: 'L' },
          { value: 'xlarge', label: 'XL' },
        ]}
        onChange={(padding) => set({ padding })}
      />
      <Choices
        label="Background"
        value={kind}
        options={[
          { value: 'none', label: 'None' },
          { value: 'surface', label: 'Soft' },
          { value: 'accent', label: 'Accent' },
          { value: 'contrast', label: 'Dark' },
          { value: 'custom', label: 'Colour' },
          { value: 'image', label: 'Image' },
        ]}
        onChange={(choice) => {
          if (choice === 'image') {
            chooseImage((picked) =>
              set({
                backgroundSrc: picked['src'],
                backgroundMediaId: picked['mediaId'],
                background: undefined,
              }),
            )
            return
          }
          set({
            backgroundSrc: undefined,
            backgroundMediaId: undefined,
            overlay: undefined,
            background: choice === 'none' ? undefined : choice === 'custom' ? '#f2d16b' : choice,
          })
        }}
      />
      {kind === 'custom' ? (
        <label className="flex items-center gap-2 text-xs font-medium">
          <input
            type="color"
            className="h-8 w-12 cursor-pointer"
            value={background ?? '#f2d16b'}
            onChange={(event) => set({ background: event.target.value })}
          />
          Background colour
        </label>
      ) : null}
      {kind === 'image' ? (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium" htmlFor={`${id}-overlay`}>
            Shade over the image: {num(attrs, 'overlay') ?? 40}%
          </label>
          <input
            id={`${id}-overlay`}
            type="range"
            min={0}
            max={MAX_OVERLAY}
            step={5}
            className="range range-xs"
            value={num(attrs, 'overlay') ?? 40}
            onChange={(event) => set({ overlay: Number(event.target.value) })}
          />
          <button
            type="button"
            className="btn btn-xs self-start"
            onClick={() =>
              chooseImage((picked) =>
                set({ backgroundSrc: picked['src'], backgroundMediaId: picked['mediaId'] }),
              )
            }
          >
            Change image
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Each element's content and layout. `set` changes the selected element; `change` anything else. */
function ContentSettings({ node }: { node: AstNode }) {
  const { change, chooseImage, select } = useBuilder()
  const id = idOf(node)
  const { attrs } = node
  const set = useSet(node)

  switch (node.type) {
    case 'section':
      return (
        <>
          <Choices
            label="Content width"
            value={str(attrs, 'width') ?? 'contained'}
            options={[
              { value: 'contained', label: 'Normal' },
              { value: 'wide', label: 'Wide' },
              { value: 'full', label: 'Full' },
            ]}
            onChange={(width) => set({ width: width === 'contained' ? undefined : width })}
          />
          <Choices
            label="Height"
            value={str(attrs, 'minHeight') ?? 'auto'}
            options={[
              { value: 'auto', label: 'Its content' },
              { value: 'half', label: 'Half screen' },
              { value: 'screen', label: 'Full screen' },
            ]}
            onChange={(minHeight) =>
              set({ minHeight: minHeight === 'auto' ? undefined : minHeight })
            }
          />
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'columns': {
      const count = node.content?.length ?? 0
      const widths = (node.content ?? []).map((column) => num(column.attrs, 'width'))
      const presets: Record<number, { label: string; widths: number[] | null }[]> = {
        2: [
          { label: 'Equal', widths: null },
          { label: '1 : 2', widths: [33, 67] },
          { label: '2 : 1', widths: [67, 33] },
          { label: '1 : 3', widths: [25, 75] },
          { label: '3 : 1', widths: [75, 25] },
        ],
        3: [
          { label: 'Equal', widths: null },
          { label: 'Wide middle', widths: [25, 50, 25] },
          { label: 'Wide first', widths: [50, 25, 25] },
        ],
      }
      const current = presets[count]?.find(
        (preset) =>
          (preset.widths === null && widths.every((width) => width === undefined)) ||
          preset.widths?.every((width, index) => widths[index] === width),
      )
      return (
        <>
          <Choices
            label="Columns"
            value={count}
            options={[1, 2, 3, 4].map((value) => ({ value, label: String(value) }))}
            onChange={(next) =>
              change((doc) => {
                const at = pathOf(doc, id)
                return at ? setColumnCount(doc, at, next) : doc
              })
            }
          />
          {presets[count] ? (
            <Choices
              label="Widths"
              value={current?.label}
              options={(presets[count] ?? []).map((preset) => ({
                value: preset.label,
                label: preset.label,
              }))}
              onChange={(label) =>
                change((doc) => {
                  const at = pathOf(doc, id)
                  const preset = presets[count]?.find((each) => each.label === label)
                  return at && preset ? setColumnWidths(doc, at, preset.widths) : doc
                })
              }
            />
          ) : null}
          <Choices
            label="Space between"
            value={str(attrs, 'gap') ?? 'medium'}
            options={SIZES}
            onChange={(gap) => set({ gap: gap === 'medium' ? undefined : gap })}
          />
          <Choices
            label="One above another"
            value={str(attrs, 'stackOn') ?? 'phone'}
            options={[
              { value: 'phone', label: 'On phones' },
              { value: 'tablet', label: 'On tablets too' },
              { value: 'never', label: 'Never' },
            ]}
            onChange={(stackOn) => set({ stackOn: stackOn === 'phone' ? undefined : stackOn })}
          />
          <Choices
            label="Line up"
            value={str(attrs, 'verticalAlign') ?? 'start'}
            options={[
              { value: 'start', label: 'Top' },
              { value: 'center', label: 'Middle' },
              { value: 'end', label: 'Bottom' },
            ]}
            onChange={(value) => set({ verticalAlign: value === 'start' ? undefined : value })}
          />
        </>
      )
    }
    case 'heading':
      return (
        <>
          <Choices
            label="Level"
            value={num(attrs, 'level') ?? 2}
            options={[
              { value: 2, label: 'Large' },
              { value: 3, label: 'Medium' },
              { value: 4, label: 'Small' },
            ]}
            onChange={(level) => set({ level })}
          />
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'paragraph':
      return (
        <Choices
          label="Alignment"
          value={str(attrs, 'align') ?? 'start'}
          options={ALIGN}
          onChange={(align) => set({ align: align === 'start' ? undefined : align })}
        />
      )
    case 'image':
      return (
        <>
          <button
            type="button"
            className="btn btn-sm self-start"
            onClick={() => chooseImage((picked) => set(picked))}
          >
            {str(attrs, 'src') ? 'Change image' : 'Choose an image'}
          </button>
          <TextSetting
            label="Alt text"
            value={str(attrs, 'alt') ?? ''}
            hint="What the image shows, for people who can’t see it."
            onChange={(alt) => set({ alt })}
          />
        </>
      )
    case 'buttons':
      return (
        <>
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
          <button
            type="button"
            className="btn btn-sm self-start"
            onClick={() => {
              const button = createElement('button')
              change((doc) => {
                const at = pathOf(doc, id)
                const here = at ? nodeAt(doc, at) : undefined
                return at && here
                  ? (insertAt(doc, at, here.content?.length ?? 0, button) ?? doc)
                  : doc
              })
              select(idOf(button))
            }}
          >
            Add a button
          </button>
        </>
      )
    case 'button':
      return (
        <>
          <TextSetting
            label="Label"
            value={str(attrs, 'label') ?? ''}
            check={(value) => (value ? null : 'A button needs a label')}
            onChange={(label) => set({ label })}
          />
          <TextSetting
            label="Link"
            value={str(attrs, 'href') ?? ''}
            placeholder="/contact or https://…"
            check={(value) =>
              value === '' || isSafeUrl(value)
                ? null
                : 'Use a web address, a page here such as /contact, or a mailto: or tel: link'
            }
            onChange={(href) => set({ href: href || undefined })}
          />
          <Choices
            label="Style"
            value={str(attrs, 'style') ?? 'primary'}
            options={[
              { value: 'primary', label: 'Main' },
              { value: 'secondary', label: 'Dark' },
              { value: 'outline', label: 'Outline' },
              { value: 'link', label: 'Link' },
            ]}
            onChange={(style) => set({ style })}
          />
          <Choices
            label="Size"
            value={str(attrs, 'size') ?? 'medium'}
            options={SIZES}
            onChange={(size) => set({ size })}
          />
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={attrs?.['newTab'] === true}
              onChange={(event) => set({ newTab: event.target.checked || undefined })}
            />
            Open in a new tab
          </label>
        </>
      )
    case 'spacer':
      return (
        <Choices
          label="Size"
          value={str(attrs, 'size') ?? 'medium'}
          options={[...SIZES, { value: 'xlarge', label: 'Extra large' }]}
          onChange={(size) => set({ size })}
        />
      )
    case 'gallery':
      return (
        <>
          <Choices
            label="Columns"
            value={num(attrs, 'columns') ?? 3}
            options={Array.from({ length: MAX_GALLERY_COLUMNS }, (_, index) => ({
              value: index + 1,
              label: String(index + 1),
            }))}
            onChange={(columns) => set({ columns })}
          />
          <Choices
            label="Space between"
            value={str(attrs, 'gap') ?? 'medium'}
            options={SIZES}
            onChange={(gap) => set({ gap: gap === 'medium' ? undefined : gap })}
          />
          <button
            type="button"
            className="btn btn-sm self-start"
            onClick={() =>
              chooseImage((picked) =>
                change((doc) => {
                  const at = pathOf(doc, id)
                  const here = at ? nodeAt(doc, at) : undefined
                  return at && here
                    ? (insertAt(doc, at, here.content?.length ?? 0, {
                        type: 'image',
                        attrs: picked,
                      }) ?? doc)
                    : doc
                }),
              )
            }
          >
            Add an image
          </button>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={attrs?.['lightbox'] === true}
              onChange={(event) => set({ lightbox: event.target.checked || undefined })}
            />
            Show an image over the page when it’s clicked
          </label>
          <p className="text-xs opacity-60">
            Drag images to reorder them. Select one to change or remove it.
          </p>
        </>
      )
    case 'embed': {
      const provider = str(attrs, 'provider') ?? 'youtube'
      const videoId = str(attrs, 'id') ?? ''
      const address = videoId
        ? provider === 'vimeo'
          ? `https://vimeo.com/${videoId}`
          : `https://www.youtube.com/watch?v=${videoId}`
        : ''
      return (
        <>
          <TextSetting
            label="Video address"
            value={address}
            placeholder="https://www.youtube.com/watch?v=…"
            hint="Paste the address of a YouTube or Vimeo video."
            check={(value) =>
              value === '' || embedFromUrl(value)
                ? null
                : 'That isn’t a YouTube or Vimeo video address'
            }
            onChange={(value) => {
              const found = embedFromUrl(value)
              set(found ? { provider: found.provider, id: found.id } : { id: undefined })
            }}
          />
          <TextSetting
            label="Title"
            value={str(attrs, 'title') ?? ''}
            hint="Read out by screen readers, as the video’s name."
            onChange={(title) => set({ title: title || undefined })}
          />
        </>
      )
    }
    case 'tabs':
      return (
        <>
          <Choices
            label="Tab names, where tabs can’t show"
            value={num(attrs, 'headingLevel') ?? 3}
            options={[
              { value: 2, label: 'Heading 2' },
              { value: 3, label: 'Heading 3' },
              { value: 4, label: 'Heading 4' },
            ]}
            onChange={(headingLevel) =>
              set({ headingLevel: headingLevel === 3 ? undefined : headingLevel })
            }
          />
          <p className="text-xs opacity-60">
            Without scripts, and to search engines, each tab is a heading over its content.
          </p>
          <AddItem
            node={node}
            max={MAX_TABS}
            label="Add a tab"
            make={(count) => newTab(count + 1)}
          />
        </>
      )
    case 'accordion':
      return (
        <>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={attrs?.['single'] === true}
              onChange={(event) => set({ single: event.target.checked || undefined })}
            />
            Keep one open at a time
          </label>
          <AddItem
            node={node}
            max={MAX_ACCORDION_ITEMS}
            label="Add an item"
            make={() => newAccordionItem()}
          />
        </>
      )
    case 'tab':
    case 'accordionItem':
      return (
        <>
          <TextSetting
            label={node.type === 'tab' ? 'Tab name' : 'Question or title'}
            value={str(attrs, 'label') ?? ''}
            check={(value) =>
              value === ''
                ? 'Give it a name, which readers click'
                : value.length > MAX_ITEM_LABEL
                  ? `Keep it to ${MAX_ITEM_LABEL} characters`
                  : null
            }
            onChange={(label) => set({ label })}
          />
          {node.type === 'accordionItem' ? (
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={attrs?.['open'] === true}
                onChange={(event) => set({ open: event.target.checked || undefined })}
              />
              Open when the page loads
            </label>
          ) : null}
          <p className="text-xs opacity-60">Its content is edited on the page, under its name.</p>
        </>
      )
    case 'slider':
      return (
        <>
          <Choices
            label="Shape"
            value={str(attrs, 'aspect') ?? 'wide'}
            options={[
              { value: 'wide', label: 'Wide' },
              { value: 'standard', label: 'Standard' },
              { value: 'square', label: 'Square' },
              { value: 'natural', label: 'As they are' },
            ]}
            onChange={(aspect) => set({ aspect })}
          />
          <TextSetting
            label="Name for screen readers"
            value={str(attrs, 'label') ?? ''}
            placeholder="Slides"
            check={(value) =>
              value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
            }
            onChange={(label) => set({ label: label || undefined })}
          />
          <button
            type="button"
            className="btn btn-sm self-start"
            disabled={(node.content?.length ?? 0) >= MAX_SLIDES}
            onClick={() =>
              chooseImage((picked) =>
                change((doc) => {
                  const at = pathOf(doc, id)
                  const here = at ? nodeAt(doc, at) : undefined
                  return at && here
                    ? (insertAt(doc, at, here.content?.length ?? 0, {
                        type: 'image',
                        attrs: picked,
                      }) ?? doc)
                    : doc
                }),
              )
            }
          >
            Add an image
          </button>
          <p className="text-xs opacity-60">
            One at a time on the site, with buttons to move between them, and swiping on phones.
            Drag images here to reorder them.
          </p>
        </>
      )
    case 'savedSection':
      return <SavedSectionSettings node={node} />
    case 'form':
      return <FormSettings node={node} />
    case 'formField':
      return <FieldSettings node={node} />
    case 'postTitle':
    case 'archiveTitle':
      return (
        <>
          <Choices
            label="Heading level"
            value={num(attrs, 'level') ?? 1}
            options={[
              { value: 1, label: 'Heading 1' },
              { value: 2, label: 'Heading 2' },
              { value: 3, label: 'Heading 3' },
            ]}
            onChange={(level) => set({ level })}
          />
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
          <p className="text-xs opacity-60">
            {node.type === 'postTitle'
              ? 'Each post’s own title.'
              : 'What the list is: a category, a tag, an author or a search.'}
          </p>
        </>
      )
    case 'postMeta':
      return (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs font-medium">Show</legend>
            {(
              [
                ['date', 'The date it was published', true],
                ['updated', 'When it was last changed', false],
                ['author', 'Who wrote it', true],
                ['readingTime', 'How long it takes to read', true],
              ] as const
            ).map(([name, label, otherwise]) => (
              <label key={name} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={typeof attrs?.[name] === 'boolean' ? attrs[name] === true : otherwise}
                  onChange={(event) => set({ [name]: event.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'postImage':
      return (
        <p className="text-xs opacity-70">
          Each post’s featured image. Posts without one show nothing here.
        </p>
      )
    case 'postContent':
      return (
        <p className="text-xs opacity-70">
          What each post says, at a width that’s comfortable to read.
        </p>
      )
    case 'postTerms':
      return (
        <>
          <Choices
            label="Which"
            value={str(attrs, 'taxonomy') ?? 'all'}
            options={[
              { value: 'all', label: 'All' },
              { value: 'category', label: 'Categories' },
              { value: 'tag', label: 'Tags' },
            ]}
            onChange={(taxonomy) => set({ taxonomy })}
          />
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'tableOfContents':
      return (
        <>
          <Choices
            label="Down to"
            value={num(attrs, 'depth') ?? 3}
            options={[
              { value: 2, label: 'Heading 2' },
              { value: 3, label: 'Heading 3' },
              { value: 4, label: 'Heading 4' },
            ]}
            onChange={(depth) => set({ depth })}
          />
          <TextSetting
            label="Title"
            value={str(attrs, 'title') ?? ''}
            placeholder="Contents"
            check={(value) =>
              value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
            }
            onChange={(title) => set({ title: title || undefined })}
          />
          <p className="text-xs opacity-60">Shown on posts with two headings or more.</p>
        </>
      )
    case 'shareLinks':
      return <ShareSettings node={node} />
    case 'postList':
      return <PostListSettings node={node} />
    case 'pagination':
      return (
        <>
          <p className="text-xs opacity-70">
            Links to newer and older pages, where a list has more than one.
          </p>
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'searchForm':
      return (
        <>
          <TextSetting
            label="Button"
            value={str(attrs, 'label') ?? ''}
            placeholder="Search"
            check={(value) => (value.length > 40 ? 'Keep it to 40 characters' : null)}
            onChange={(label) => set({ label: label || undefined })}
          />
          <TextSetting
            label="Hint in the box"
            value={str(attrs, 'placeholder') ?? ''}
            placeholder="What are you looking for?"
            check={(value) =>
              value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
            }
            onChange={(placeholder) => set({ placeholder: placeholder || undefined })}
          />
        </>
      )
    case 'icon':
      return <IconSettings node={node} />
    case 'socialLinks':
      return <SocialSettings node={node} />
    case 'counter':
      return <CounterSettings node={node} />
    case 'countdown':
      return <CountdownSettings node={node} />
    case 'progressBar':
      return <ProgressSettings node={node} />
    case 'notice':
      return <NoticeSettings node={node} />
    case 'rating':
      return <RatingSettings node={node} />
    case 'iconBox':
      return <IconBoxSettings node={node} />
    case 'map':
      return <MapSettings node={node} />
    case 'html':
      return <HtmlSettings node={node} />
    case 'audio':
      return <AudioSettings node={node} />
    case 'siteTitle':
      return (
        <>
          <p className="text-xs opacity-70">
            The site’s title, from Settings, General, linking to the home page.
          </p>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={attrs?.['tagline'] === true}
              onChange={(event) => set({ tagline: event.target.checked })}
            />
            Show the tagline under it
          </label>
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    case 'siteMenu':
      return <MenuSettings node={node} />
    case 'copyright':
      return (
        <>
          <p className="text-xs opacity-70">
            © this year and the site’s title, then your own words.
          </p>
          <TextSetting
            label="Words after it"
            value={str(attrs, 'text') ?? ''}
            placeholder="All rights reserved."
            check={(value) =>
              value.length > MAX_COPYRIGHT_TEXT
                ? `Keep it to ${MAX_COPYRIGHT_TEXT} characters`
                : null
            }
            onChange={(text) => set({ text })}
          />
          <Choices
            label="Alignment"
            value={str(attrs, 'align') ?? 'start'}
            options={ALIGN}
            onChange={(align) => set({ align: align === 'start' ? undefined : align })}
          />
        </>
      )
    default:
      if (isPluginBlockType(node.type)) return <PluginBlockSettings node={node} />
      return <p className="text-xs opacity-70">Edit its words on the page.</p>
  }
}

const FIELD_KINDS: { value: FormFieldKind; label: string }[] = [
  { value: 'text', label: 'Short answer' },
  { value: 'textarea', label: 'Long answer' },
  { value: 'email', label: 'Email address' },
  { value: 'phone', label: 'Phone number' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Dropdown' },
  { value: 'radio', label: 'One of several' },
  { value: 'checkboxes', label: 'Any of several' },
  { value: 'checkbox', label: 'A tick box' },
  { value: 'file', label: 'File upload' },
]

/** A form's name in the inbox, its button and its thanks, and adding a field. */
function FormSettings({ node }: { node: AstNode }) {
  const { change, select } = useBuilder()
  const { attrs } = node
  const set = useSet(node)
  const id = idOf(node)
  const kindId = useId()
  const [kind, setKind] = useState<FormFieldKind>('text')
  const count = node.content?.length ?? 0
  return (
    <>
      <TextSetting
        label="Name"
        value={str(attrs, 'name') ?? ''}
        hint="What it’s called in the inbox, under Forms."
        check={(value) =>
          value === ''
            ? 'Give it a name'
            : value.length > MAX_FORM_NAME
              ? `Keep it to ${MAX_FORM_NAME} characters`
              : null
        }
        onChange={(name) => set({ name })}
      />
      <TextSetting
        label="Button"
        value={str(attrs, 'submitLabel') ?? ''}
        placeholder="Send"
        check={(value) => (value.length > 60 ? 'Keep it to 60 characters' : null)}
        onChange={(submitLabel) => set({ submitLabel: submitLabel || undefined })}
      />
      <TextSetting
        label="Thanks, once it’s sent"
        value={str(attrs, 'successMessage') ?? ''}
        placeholder="Thank you. Your message has been sent."
        check={(value) =>
          value.length > MAX_SUCCESS_MESSAGE ? `Keep it to ${MAX_SUCCESS_MESSAGE} characters` : null
        }
        onChange={(successMessage) => set({ successMessage: successMessage || undefined })}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={kindId} className="text-xs font-medium">
          Add a field
        </label>
        <div className="flex gap-1">
          <select
            id={kindId}
            className="select select-sm flex-1"
            value={kind}
            onChange={(event) => setKind(event.target.value as FormFieldKind)}
          >
            {FIELD_KINDS.map((each) => (
              <option key={each.value} value={each.value}>
                {each.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-sm"
            disabled={count >= MAX_FORM_FIELDS}
            onClick={() => {
              const field = newField(
                kind,
                FIELD_KINDS.find((each) => each.value === kind)?.label ?? 'A question',
              )
              change((doc) => {
                const at = pathOf(doc, id)
                const here = at ? nodeAt(doc, at) : undefined
                return at && here
                  ? (insertAt(doc, at, here.content?.length ?? 0, field) ?? doc)
                  : doc
              })
              select(idOf(field))
            }}
          >
            Add
          </button>
        </div>
      </div>
      <p className="text-xs opacity-60">
        What’s sent arrives under Forms in the admin, with an email notice if one’s set up there.
      </p>
    </>
  )
}

/** One question: what kind, its words, whether it's needed, and its choices. */
function FieldSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const optionsId = useId()
  const kind = (str(attrs, 'kind') ?? 'text') as FormFieldKind
  const options = Array.isArray(attrs?.['options'])
    ? (attrs['options'] as unknown[]).filter((each): each is string => typeof each === 'string')
    : []
  const joined = options.join('\n')
  const [draft, setDraft] = useState(joined)
  // Changed elsewhere, such as by undo: shown afresh.
  useEffect(() => setDraft(joined), [joined])
  const takesChoices = (choiceKinds as readonly string[]).includes(kind)
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${optionsId}-kind`} className="text-xs font-medium">
          Kind
        </label>
        <select
          id={`${optionsId}-kind`}
          className="select select-sm w-full"
          value={kind}
          onChange={(event) => {
            const next = event.target.value as FormFieldKind
            set({
              kind: next,
              ...((choiceKinds as readonly string[]).includes(next) && options.length === 0
                ? { options: ['First choice', 'Second choice'] }
                : {}),
            })
          }}
        >
          {FIELD_KINDS.map((each) => (
            <option key={each.value} value={each.value}>
              {each.label}
            </option>
          ))}
        </select>
      </div>
      <TextSetting
        label="Question"
        value={str(attrs, 'label') ?? ''}
        check={(value) =>
          value === ''
            ? 'Say what’s being asked'
            : value.length > MAX_FIELD_LABEL
              ? `Keep it to ${MAX_FIELD_LABEL} characters`
              : null
        }
        onChange={(label) => set({ label })}
      />
      <label className="flex items-center gap-2 text-xs font-medium">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={attrs?.['required'] === true}
          onChange={(event) => set({ required: event.target.checked })}
        />
        Needs an answer
      </label>
      {takesChoices ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={optionsId} className="text-xs font-medium">
            Choices, one a line
          </label>
          <textarea
            id={optionsId}
            className="textarea textarea-sm w-full"
            rows={4}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              const lines = event.target.value
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line !== '')
                .slice(0, MAX_FIELD_OPTIONS)
              set({ options: [...new Set(lines)] })
            }}
          />
          {options.length === 0 ? (
            <p className="text-xs text-error">Give it at least one choice, or it won’t show.</p>
          ) : null}
        </div>
      ) : null}
      {kind !== 'checkbox' && kind !== 'file' && !takesChoices ? (
        <TextSetting
          label="Hint in the box"
          value={str(attrs, 'placeholder') ?? ''}
          check={(value) =>
            value.length > MAX_FIELD_LABEL ? `Keep it to ${MAX_FIELD_LABEL} characters` : null
          }
          onChange={(placeholder) => set({ placeholder: placeholder || undefined })}
        />
      ) : null}
      <TextSetting
        label="Help under it"
        value={str(attrs, 'help') ?? ''}
        {...(kind === 'file' ? { hint: 'Files: a picture or a PDF, up to 10 MB.' } : {})}
        check={(value) =>
          value.length > MAX_FIELD_HELP ? `Keep it to ${MAX_FIELD_HELP} characters` : null
        }
        onChange={(help) => set({ help: help || undefined })}
      />
    </>
  )
}

/** Where a post can be shared from its page, and how the links look. */
function ShareSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const chosen = Array.isArray(attrs?.['networks'])
    ? (attrs['networks'] as unknown[]).filter((each): each is ShareNetwork =>
        (shareNetworks as readonly unknown[]).includes(each),
      )
    : [...shareNetworks]
  const names: Record<ShareNetwork, string> = {
    x: 'X',
    facebook: 'Facebook',
    linkedin: 'LinkedIn',
    bluesky: 'Bluesky',
    whatsapp: 'WhatsApp',
    email: 'Email',
  }
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Share on</legend>
        {shareNetworks.map((network) => (
          <label key={network} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={chosen.includes(network)}
              onChange={(event) =>
                set({
                  networks: shareNetworks.filter((each) =>
                    each === network ? event.target.checked : chosen.includes(each),
                  ),
                })
              }
            />
            {names[network]}
          </label>
        ))}
      </fieldset>
      <Choices
        label="Look"
        value={str(attrs, 'shape') ?? 'plain'}
        options={[
          { value: 'plain', label: 'Just the marks' },
          { value: 'circle', label: 'In circles' },
        ]}
        onChange={(shape) => set({ shape })}
      />
      <Choices
        label="Size"
        value={str(attrs, 'size') ?? 'small'}
        options={SIZES}
        onChange={(size) => set({ size })}
      />
    </>
  )
}

/** Which posts a list shows, how many, and how. */
function PostListSettings({ node }: { node: AstNode }) {
  const { template } = useBuilder()
  const { attrs } = node
  const set = useSet(node)
  const source = str(attrs, 'source') ?? 'recent'
  const layout = str(attrs, 'layout') ?? 'grid'
  const sources = [
    ...(template === 'archive' || source === 'listing'
      ? [{ value: 'listing', label: 'The list’s own' }]
      : []),
    { value: 'recent', label: 'The latest' },
    ...(template === 'single' || source === 'related'
      ? [{ value: 'related', label: 'Like this post' }]
      : []),
  ]
  const shows = (name: string) => attrs?.[name] !== false
  return (
    <>
      <Choices
        label="Posts"
        value={source}
        options={sources}
        onChange={(next) => set({ source: next })}
      />
      {source === 'listing' ? (
        <p className="text-xs opacity-60">As many as Settings, General shows on a page.</p>
      ) : (
        <Choices
          label="How many"
          value={num(attrs, 'count') ?? 3}
          options={[1, 2, 3, 4, 5, 6, 8, 10, 12].map((count) => ({
            value: count,
            label: String(count),
          }))}
          onChange={(count) => set({ count })}
        />
      )}
      <Choices
        label="As"
        value={layout}
        options={[
          { value: 'grid', label: 'Cards' },
          { value: 'list', label: 'A list' },
        ]}
        onChange={(next) => set({ layout: next })}
      />
      {layout === 'grid' ? (
        <Choices
          label="Columns"
          value={num(attrs, 'columns') ?? 3}
          options={Array.from({ length: MAX_POST_LIST_COLUMNS }, (_, index) => ({
            value: index + 1,
            label: String(index + 1),
          }))}
          onChange={(columns) => set({ columns })}
        />
      ) : null}
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Show</legend>
        {(
          [
            ['showImage', 'The featured image'],
            ['showDate', 'The date'],
            ['showExcerpt', 'The excerpt'],
          ] as const
        ).map(([name, label]) => (
          <label key={name} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={shows(name)}
              onChange={(event) => set({ [name]: event.target.checked ? undefined : false })}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </>
  )
}

/** Adds one more tab or accordion item at the end, up to a limit. */
function AddItem({
  node,
  max,
  label,
  make,
}: {
  node: AstNode
  max: number
  label: string
  make: (count: number) => AstNode
}) {
  const { change, select } = useBuilder()
  const id = idOf(node)
  const count = node.content?.length ?? 0
  return (
    <button
      type="button"
      className="btn btn-sm self-start"
      disabled={count >= max}
      onClick={() => {
        const item = make(count)
        change((doc) => {
          const at = pathOf(doc, id)
          const here = at ? nodeAt(doc, at) : undefined
          return at && here ? (insertAt(doc, at, here.content?.length ?? 0, item) ?? doc) : doc
        })
        select(idOf(item))
      }}
    >
      {label}
    </button>
  )
}

/** The icon, chosen from the renderer's own set, its size, and a name if it means something. */
function IconSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const current = str(attrs, 'name')
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Icon</legend>
        <div className="grid grid-cols-6 gap-1">
          {iconNames.map((name) => (
            <button
              key={name}
              type="button"
              className={`btn btn-square btn-sm ${current === name ? 'btn-primary' : 'btn-ghost'}`}
              aria-label={name.replace('-', ' ')}
              aria-pressed={current === name}
              title={name.replace('-', ' ')}
              onClick={() => set({ name })}
            >
              <span
                className="text-lg"
                // biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's own drawings, constants of its code.
                dangerouslySetInnerHTML={{ __html: iconSvg(name) }}
              />
            </button>
          ))}
        </div>
      </fieldset>
      <Choices
        label="Size"
        value={str(attrs, 'size') ?? 'medium'}
        options={[...SIZES, { value: 'xlarge', label: 'Extra large' }]}
        onChange={(size) => set({ size })}
      />
      <Choices
        label="Alignment"
        value={str(attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
      <TextSetting
        label="What it means"
        value={str(attrs, 'label') ?? ''}
        hint="Read out by screen readers. Leave it empty for an icon that’s only decoration."
        check={(value) =>
          value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
        }
        onChange={(label) => set({ label: label || undefined })}
      />
      <p className="text-xs opacity-60">Its colour is the text’s, under Style.</p>
    </>
  )
}

/** A whole number setting, kept within its limits, saved as it's typed when it's a number. */
function NumberSetting({
  label,
  value,
  min,
  max,
  step = 1,
  hint,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  hint?: string
  onChange: (value: number) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        className="input input-sm w-full"
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => {
          setDraft(event.target.value)
          const number = Number(event.target.value)
          if (event.target.value.trim() !== '' && Number.isFinite(number)) {
            onChange(Math.min(max, Math.max(min, Math.round(number / step) * step)))
          }
        }}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs opacity-60">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** A few lines of plain text, saved as they're typed. */
function TextAreaSetting({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: string
  max: number
  onChange: (value: string) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <textarea
        id={id}
        className="textarea textarea-sm w-full"
        rows={3}
        maxLength={max}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          onChange(event.target.value)
        }}
      />
    </div>
  )
}

const tooLong = (max: number) => (value: string) =>
  value.length > max ? `Keep it to ${max} characters` : null

function CounterSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const counter = counterOf(node.attrs)
  return (
    <>
      <NumberSetting
        label="Number"
        value={counter.value}
        min={0}
        max={MAX_COUNTER}
        hint="It counts up to this on the site as it comes into view."
        onChange={(value) => set({ value })}
      />
      <div className="grid grid-cols-2 gap-2">
        <TextSetting
          label="Before it"
          value={counter.prefix}
          placeholder="$"
          check={tooLong(MAX_AFFIX)}
          onChange={(prefix) => set({ prefix: prefix || undefined })}
        />
        <TextSetting
          label="After it"
          value={counter.suffix}
          placeholder="+"
          check={tooLong(MAX_AFFIX)}
          onChange={(suffix) => set({ suffix: suffix || undefined })}
        />
      </div>
      <TextSetting
        label="What it counts"
        value={counter.label}
        placeholder="Happy customers"
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(label) => set({ label: label || undefined })}
      />
      <Choices
        label="Alignment"
        value={str(node.attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
    </>
  )
}

function CountdownSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const countdown = countdownOf(node.attrs)
  return (
    <>
      <label className="flex flex-col gap-1 text-xs font-medium">
        Counts down to
        <input
          type="datetime-local"
          className="input input-sm w-full"
          value={momentToField(countdown.until)}
          onChange={(event) => {
            const until = momentFromField(event.target.value)
            if (until) set({ until })
          }}
        />
        <span className="font-normal opacity-70">In your own time zone.</span>
      </label>
      <TextSetting
        label="Words above it"
        value={countdown.label}
        placeholder="Starts in"
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(label) => set({ label: label || undefined })}
      />
      <TextSetting
        label="When the time has come"
        value={countdown.done}
        placeholder="It has begun"
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(done) => set({ done: done || undefined })}
      />
      <Choices
        label="Alignment"
        value={str(node.attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
    </>
  )
}

function ProgressSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const progress = progressOf(node.attrs)
  return (
    <>
      <TextSetting
        label="Label"
        value={progress.label}
        placeholder="Design"
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(label) => set({ label: label || undefined })}
      />
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-xs font-medium">
          <span aria-hidden="true">How full</span>
          <span className="tabular-nums opacity-70">{progress.percent}%</span>
        </div>
        <input
          type="range"
          className="range range-xs range-primary"
          aria-label="How full, in percent"
          min={0}
          max={100}
          step={1}
          value={progress.percent}
          onChange={(event) => set({ percent: Number(event.target.value) })}
        />
      </div>
      <p className="text-xs opacity-60">The bar is in the accent colour, and fills as it’s seen.</p>
    </>
  )
}

const TONE_LABELS = {
  info: 'Information',
  success: 'Success',
  warning: 'Warning',
  danger: 'Danger',
} as const

function NoticeSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const notice = noticeOf(node.attrs)
  return (
    <>
      <Choices
        label="Kind"
        value={notice.tone}
        options={noticeTones.map((tone) => ({ value: tone, label: TONE_LABELS[tone] }))}
        onChange={(tone) => set({ tone })}
      />
      <TextSetting
        label="Title"
        value={notice.title}
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(title) => set({ title: title || undefined })}
      />
      <TextAreaSetting
        label="Message"
        value={notice.text}
        max={MAX_WIDGET_TEXT}
        onChange={(text) => set({ text: text || undefined })}
      />
    </>
  )
}

function RatingSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const rating = ratingOf(node.attrs)
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Stars</legend>
        <div className="join flex-wrap">
          {[1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((value) => (
            <button
              key={value}
              type="button"
              className={`btn btn-xs join-item ${rating.value === value ? 'btn-primary' : ''}`}
              aria-pressed={rating.value === value}
              aria-label={`${value} out of 5`}
              onClick={() => set({ value })}
            >
              {value}
            </button>
          ))}
        </div>
      </fieldset>
      <TextSetting
        label="Beside the stars"
        value={rating.label}
        placeholder="Rated 4.9 by 200 customers"
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(label) => set({ label: label || undefined })}
      />
      <Choices
        label="Alignment"
        value={str(node.attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
    </>
  )
}

function IconBoxSettings({ node }: { node: AstNode }) {
  const set = useSet(node)
  const box = iconBoxOf(node.attrs)
  return (
    <>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Icon</legend>
        <div className="grid grid-cols-6 gap-1">
          {iconNames.map((name) => (
            <button
              key={name}
              type="button"
              className={`btn btn-square btn-sm ${box.icon === name ? 'btn-primary' : 'btn-ghost'}`}
              aria-label={name.replace('-', ' ')}
              aria-pressed={box.icon === name}
              title={name.replace('-', ' ')}
              onClick={() => set({ icon: name })}
            >
              <span
                className="text-lg"
                // biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's own drawings, constants of its code.
                dangerouslySetInnerHTML={{ __html: iconSvg(name) }}
              />
            </button>
          ))}
        </div>
      </fieldset>
      <TextSetting
        label="Title"
        value={box.title}
        check={tooLong(MAX_WIDGET_LABEL)}
        onChange={(title) => set({ title: title || undefined })}
      />
      <TextAreaSetting
        label="Text"
        value={box.text}
        max={MAX_WIDGET_TEXT}
        onChange={(text) => set({ text: text || undefined })}
      />
      <TextSetting
        label="Link"
        value={str(node.attrs, 'href') ?? ''}
        placeholder="/services"
        hint="Optional. A page of the site, or a full address."
        check={(value) =>
          value === '' || isSafeUrl(value) ? null : 'Use an address starting with / or https://'
        }
        onChange={(href) => set({ href: href || undefined })}
      />
      {box.href ? (
        <TextSetting
          label="Link text"
          value={str(node.attrs, 'linkLabel') ?? ''}
          placeholder="Find out more"
          check={tooLong(MAX_WIDGET_LABEL)}
          onChange={(linkLabel) => set({ linkLabel: linkLabel || undefined })}
        />
      ) : null}
      <Choices
        label="Icon position"
        value={box.layout}
        options={[
          { value: 'stacked', label: 'Above' },
          { value: 'beside', label: 'Beside' },
        ]}
        onChange={(layout) => set({ layout })}
      />
      <Choices
        label="Alignment"
        value={str(node.attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
    </>
  )
}

interface SocialRow {
  network: SocialNetwork
  url: string
}

const linksOf = (value: unknown): SocialRow[] =>
  Array.isArray(value)
    ? value.flatMap((item) => {
        const { network, url } = (item ?? {}) as { network?: unknown; url?: unknown }
        return socialNetworks.some((each) => each.id === network) && typeof url === 'string'
          ? [{ network: network as SocialNetwork, url }]
          : []
      })
    : []

/**
 * The social links, one row each: where it goes and its address. An address that can't be used is
 * kept while it's being typed, says why, and isn't shown on the site.
 */
function SocialSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const links = linksOf(attrs?.['links'])
  const save = (next: SocialRow[]) => set({ links: next })
  const hint = (network: SocialNetwork) =>
    network === 'email'
      ? 'mailto:you@example.com'
      : network === 'rss'
        ? '/feed or https://…'
        : 'https://…'
  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-xs font-medium">Links</legend>
        {links.length === 0 ? <p className="text-xs opacity-60">No links yet.</p> : null}
        {links.map((link, index) => {
          const problem =
            link.url !== '' && !isSocialUrl(link.network, link.url.trim())
              ? link.network === 'email'
                ? 'Write it as mailto: and the address'
                : 'Use a full web address, starting https://'
              : null
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own but their place.
            <div key={index} className="flex flex-col gap-1 rounded-box border border-base-300 p-2">
              <div className="flex gap-1">
                <select
                  className="select select-xs flex-1"
                  aria-label={`Link ${index + 1}: where it goes`}
                  value={link.network}
                  onChange={(event) =>
                    save(
                      links.map((each, at) =>
                        at === index
                          ? { ...each, network: event.target.value as SocialNetwork }
                          : each,
                      ),
                    )
                  }
                >
                  {socialNetworks.map((network) => (
                    <option key={network.id} value={network.id}>
                      {network.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  aria-label={`Remove link ${index + 1}`}
                  onClick={() => save(links.filter((_, at) => at !== index))}
                >
                  ✕
                </button>
              </div>
              <input
                className={`input input-xs w-full ${problem ? 'input-error' : ''}`}
                aria-label={`Link ${index + 1}: address`}
                aria-invalid={problem ? true : undefined}
                placeholder={hint(link.network)}
                value={link.url}
                onChange={(event) =>
                  save(
                    links.map((each, at) =>
                      at === index ? { ...each, url: event.target.value } : each,
                    ),
                  )
                }
              />
              {problem ? <p className="text-xs text-error">{problem}</p> : null}
            </div>
          )
        })}
        <button
          type="button"
          className="btn btn-sm self-start"
          disabled={links.length >= MAX_SOCIAL_LINKS}
          onClick={() => save([...links, { network: 'instagram', url: '' }])}
        >
          Add a link
        </button>
      </fieldset>
      <Choices
        label="Size"
        value={str(attrs, 'size') ?? 'medium'}
        options={[...SIZES, { value: 'xlarge', label: 'Extra large' }]}
        onChange={(size) => set({ size })}
      />
      <Choices
        label="Look"
        value={str(attrs, 'shape') ?? 'plain'}
        options={[
          { value: 'plain', label: 'Just the marks' },
          { value: 'circle', label: 'In circles' },
        ]}
        onChange={(shape) => set({ shape })}
      />
      <Choices
        label="Alignment"
        value={str(attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
    </>
  )
}

/** Where the map shows: a place pasted as coordinates or a link, how close, and how tall. */
/**
 * An HTML element's code, height and name. Only those who hold `code.manage` may change the code;
 * anyone else who can edit the page sees it, and may still move the element or take it away.
 */
function HtmlSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const { canWriteCode } = useBuilder()
  const set = useSet(node)
  const codeId = useId()
  const heightId = useId()
  const code = str(attrs, 'code') ?? ''
  const height = num(attrs, 'height') ?? DEFAULT_HTML_HEIGHT
  const [heightDraft, setHeightDraft] = useState(String(height))
  useEffect(() => setHeightDraft(String(height)), [height])
  const heightValue = Number(heightDraft)
  const heightProblem =
    Number.isInteger(heightValue) &&
    heightValue >= MIN_HTML_HEIGHT &&
    heightValue <= MAX_HTML_HEIGHT
      ? null
      : `From ${MIN_HTML_HEIGHT} to ${MAX_HTML_HEIGHT} pixels`
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={codeId} className="text-xs font-medium">
          Code
        </label>
        <textarea
          id={codeId}
          className="textarea textarea-sm w-full font-mono"
          rows={10}
          spellCheck={false}
          readOnly={!canWriteCode}
          maxLength={MAX_HTML_CODE}
          placeholder={'<p>Hello</p>\n<script>…</script>'}
          aria-describedby={`${codeId}-note`}
          value={code}
          onChange={(event) => set({ code: event.target.value })}
        />
        <p id={`${codeId}-note`} className="text-xs opacity-60">
          {canWriteCode
            ? 'HTML, CSS and scripts, run on the site in a frame of their own: they can’t reach the page around them or who’s signed in. Shown here as code.'
            : 'Only a super admin can change the code. You can still move this element or take it away.'}
        </p>
        {code.trim() === '' ? (
          <p className="text-xs text-warning">Empty, so the site shows nothing here.</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={heightId} className="text-xs font-medium">
          Height, in pixels
        </label>
        <input
          id={heightId}
          type="number"
          className={`input input-sm w-full ${heightProblem ? 'input-error' : ''}`}
          min={MIN_HTML_HEIGHT}
          max={MAX_HTML_HEIGHT}
          step={10}
          value={heightDraft}
          aria-invalid={heightProblem ? true : undefined}
          aria-describedby={`${heightId}-hint`}
          onChange={(event) => {
            setHeightDraft(event.target.value)
            const value = Number(event.target.value)
            if (Number.isInteger(value) && value >= MIN_HTML_HEIGHT && value <= MAX_HTML_HEIGHT) {
              set({ height: value })
            }
          }}
        />
        <p
          id={`${heightId}-hint`}
          className={`text-xs ${heightProblem ? 'text-error' : 'opacity-60'}`}
        >
          {heightProblem ?? 'The frame can’t size itself to its code, so say how tall it is.'}
        </p>
      </div>
      <TextSetting
        label="What it is"
        value={str(attrs, 'title') ?? ''}
        placeholder="Booking calendar"
        hint="Read out by screen readers, which can’t tell from the frame."
        check={(value) =>
          value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
        }
        onChange={(title) => set({ title: title || undefined })}
      />
    </>
  )
}

function MapSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const zoomId = useId()
  const place = mapPlaceOf(attrs)
  return (
    <>
      <TextSetting
        label="Place"
        value={place ? `${place.lat}, ${place.lon}` : ''}
        placeholder="51.5072, -0.1276"
        hint="Coordinates, or a link to the place on OpenStreetMap or Google Maps."
        check={(value) =>
          value === '' || parseMapPlace(value)
            ? null
            : 'That isn’t a place. Paste coordinates, or a link from a map.'
        }
        onChange={(value) => {
          const found = parseMapPlace(value)
          if (!found) return
          // A link's own zoom is kept; plain coordinates keep the zoom chosen here.
          const zoomed = /[#@&?]/.test(value)
          set({ lat: found.lat, lon: found.lon, ...(zoomed ? { zoom: found.zoom } : {}) })
        }}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={zoomId} className="text-xs font-medium">
          Zoom: {place?.zoom ?? num(attrs, 'zoom') ?? 15}
        </label>
        <input
          id={zoomId}
          type="range"
          className="range range-xs"
          min={MIN_MAP_ZOOM}
          max={MAX_MAP_ZOOM}
          value={place?.zoom ?? num(attrs, 'zoom') ?? 15}
          onChange={(event) => set({ zoom: Number(event.target.value) })}
        />
      </div>
      <Choices
        label="Height"
        value={str(attrs, 'height') ?? 'medium'}
        options={SIZES}
        onChange={(height) => set({ height: height === 'medium' ? undefined : height })}
      />
      <TextSetting
        label="Name of the place"
        value={str(attrs, 'title') ?? ''}
        placeholder="Our shop"
        hint="Shown under the map, and read out by screen readers."
        check={(value) =>
          value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
        }
        onChange={(title) => set({ title: title || undefined })}
      />
      <p className="text-xs opacity-60">
        From OpenStreetMap, which sets no cookies and needs no account.
      </p>
    </>
  )
}

/** A sound from the media library, or the address of one elsewhere, and its title. */
function AudioSettings({ node }: { node: AstNode }) {
  const { attrs } = node
  const set = useSet(node)
  const [picking, setPicking] = useState(false)
  return (
    <>
      <button type="button" className="btn btn-sm self-start" onClick={() => setPicking(true)}>
        Choose from the library
      </button>
      <TextSetting
        label="Address"
        value={str(attrs, 'src') ?? ''}
        placeholder="https://…/episode.mp3"
        check={(value) =>
          value === '' || (isSafeUrl(value) && !/^\s*(?:mailto|tel):/i.test(value))
            ? null
            : 'Use a web address, or choose a file from the library'
        }
        onChange={(src) => set({ src, mediaId: undefined })}
      />
      <TextSetting
        label="Title"
        value={str(attrs, 'title') ?? ''}
        hint="Shown above the player, and read out by screen readers."
        check={(value) =>
          value.length > MAX_ITEM_LABEL ? `Keep it to ${MAX_ITEM_LABEL} characters` : null
        }
        onChange={(title) => set({ title: title || undefined })}
      />
      <MediaPicker
        open={picking}
        title="Choose a sound"
        confirmLabel="Use it"
        kind="audio"
        onClose={() => setPicking(false)}
        onPick={({ item }) => {
          set({ src: item.url, mediaId: item.id })
          setPicking(false)
        }}
      />
    </>
  )
}

/** Which of the site's menus shows, and how. The links themselves are kept under Settings, Menus. */
function MenuSettings({ node }: { node: AstNode }) {
  const { site } = useBuilder()
  const { attrs } = node
  const set = useSet(node)
  const current = str(attrs, 'menu') ?? DEFAULT_MENU
  // The menus the site has, and the one chosen even if it has gone, so the choice still shows.
  const names = [...new Set([...Object.keys(site?.menus ?? {}), current])].sort((a, b) =>
    a === DEFAULT_MENU ? -1 : b === DEFAULT_MENU ? 1 : a.localeCompare(b),
  )
  return (
    <>
      <Choices
        label="Menu"
        value={current}
        options={names.map((name) => ({ value: name, label: name }))}
        onChange={(menu) => set({ menu })}
      />
      <p className="text-xs opacity-70">
        Its links are set under Settings, Menus, and show here as soon as they’re saved.
      </p>
      <Choices
        label="Links"
        value={str(attrs, 'layout') ?? 'row'}
        options={[
          { value: 'row', label: 'Along a line' },
          { value: 'column', label: 'One under another' },
        ]}
        onChange={(layout) => set({ layout })}
      />
      <Choices
        label="Alignment"
        value={str(attrs, 'align') ?? 'start'}
        options={ALIGN}
        onChange={(align) => set({ align: align === 'start' ? undefined : align })}
      />
      <TextSetting
        label="Name for screen readers"
        value={str(attrs, 'label') ?? ''}
        placeholder={current === DEFAULT_MENU ? 'Main' : current}
        hint="Said before the links, so people know which menu it is."
        check={(value) => (value.length > 100 ? 'Keep it to 100 characters' : null)}
        onChange={(label) => set({ label: label || undefined })}
      />
    </>
  )
}

const ANIMATION_LABELS: Record<Animation, string> = {
  fade: 'Fade in',
  rise: 'Rise into place',
  zoom: 'Grow into place',
  'slide-start': 'Slide in from the start',
  'slide-end': 'Slide in from the end',
  flip: 'Tip up into place',
}

const HOVER_LABELS: Record<HoverEffect, string> = {
  lift: 'Lift, with a shadow',
  grow: 'Grow a little',
  glow: 'Glow in the accent colour',
  brighten: 'Brighten',
}

/** Whether each device shows the elements picked, how they come into view, and a section's anchor. */
function OtherSettings({ nodes }: { nodes: readonly AstNode[] }) {
  const { change } = useBuilder()
  const animationId = useId()
  const ids = nodes.map(idOf)
  const designs = nodes.map((node) => designOf(node.attrs))
  const hiddenEverywhere = designs.every((design) =>
    devices.every((device) => isHiddenOn(design, device)),
  )
  const show = (device: Device, shown: boolean) =>
    change((doc) =>
      ids.reduce((current, id) => {
        const at = pathOf(current, id)
        if (!at) return current
        const here = nodeAt(current, at) as AstNode
        return setAttrs(current, at, {
          design: withHidden(here.attrs?.['design'], device, !shown),
        })
      }, doc),
    )
  const animate = (animation: Animation | undefined) =>
    change((doc) =>
      ids.reduce((current, id) => {
        const at = pathOf(current, id)
        if (!at) return current
        const here = nodeAt(current, at) as AstNode
        return setAttrs(current, at, {
          design: withAnimation(here.attrs?.['design'], animation),
        })
      }, doc),
    )
  const hoverAll = (hover: HoverEffect | undefined) =>
    change((doc) =>
      ids.reduce((current, id) => {
        const at = pathOf(current, id)
        if (!at) return current
        const here = nodeAt(current, at) as AstNode
        return setAttrs(current, at, { design: withHover(here.attrs?.['design'], hover) })
      }, doc),
    )
  const hovers = designs.map((design) => design?.hover ?? '')
  const hoverMixed = hovers.some((each) => each !== hovers[0])
  const chosen = designs.map((design) => design?.animation ?? '')
  const animationMixed = chosen.some((each) => each !== chosen[0])
  const single = nodes.length === 1 ? nodes[0] : undefined
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={animationId} className="text-xs font-medium">
          As it scrolls into view
        </label>
        <select
          id={animationId}
          aria-describedby={`${animationId}-hint`}
          className="select select-sm"
          value={animationMixed ? 'mixed' : chosen[0]}
          onChange={(event) => {
            const value = event.target.value
            if (value === 'mixed') return
            animate(
              (animations as readonly string[]).includes(value) ? (value as Animation) : undefined,
            )
          }}
        >
          {animationMixed ? (
            <option value="mixed" disabled>
              Different for each
            </option>
          ) : null}
          <option value="">Just there</option>
          {animations.map((animation) => (
            <option key={animation} value={animation}>
              {ANIMATION_LABELS[animation]}
            </option>
          ))}
        </select>
        <p id={`${animationId}-hint`} className="text-xs opacity-60">
          Shown on the site, once, as it comes into view. Never for readers who ask for less motion.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${animationId}-hover`} className="text-xs font-medium">
          When the pointer is over it
        </label>
        <select
          id={`${animationId}-hover`}
          className="select select-sm"
          value={hoverMixed ? 'mixed' : hovers[0]}
          onChange={(event) => {
            const value = event.target.value
            if (value === 'mixed') return
            hoverAll(
              (hoverEffects as readonly string[]).includes(value)
                ? (value as HoverEffect)
                : undefined,
            )
          }}
        >
          {hoverMixed ? (
            <option value="mixed" disabled>
              Different for each
            </option>
          ) : null}
          <option value="">Nothing</option>
          {hoverEffects.map((hover) => (
            <option key={hover} value={hover}>
              {HOVER_LABELS[hover]}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium">Show on</legend>
        {devices.map((device) => {
          const hidden = designs.map((design) => isHiddenOn(design, device))
          const mixed = hidden.some((each) => each !== hidden[0])
          return (
            <label key={device} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={!mixed && !hidden[0]}
                ref={(input) => {
                  if (input) input.indeterminate = mixed
                }}
                onChange={(event) => show(device, event.target.checked)}
              />
              {DEVICE_NAMES[device][0]?.toUpperCase()}
              {DEVICE_NAMES[device].slice(1)}
            </label>
          )
        })}
        <p className="text-xs opacity-60">
          Hidden elements stay on the page here, faded, so you can find them again.
        </p>
        {hiddenEverywhere ? (
          <p className="text-xs text-warning" role="status">
            Hidden on every device: visitors won’t see it at all.
          </p>
        ) : null}
      </fieldset>
      {single?.type === 'section' ? <AnchorSetting key={idOf(single)} node={single} /> : null}
    </div>
  )
}

function AnchorSetting({ node }: { node: AstNode }) {
  const set = useSet(node)
  return (
    <TextSetting
      label="Anchor"
      value={str(node.attrs, 'anchor') ?? ''}
      placeholder="pricing"
      hint="Lets a menu link straight here, as #pricing."
      check={(value) =>
        value === '' || ANCHOR.test(value)
          ? null
          : 'Use lower-case letters, digits and hyphens, starting with a letter'
      }
      onChange={(anchor) => set({ anchor: anchor || undefined })}
    />
  )
}

type Tab = 'content' | 'style' | 'settings'
const TABS: { id: Tab; label: string }[] = [
  { id: 'content', label: 'Content' },
  { id: 'style', label: 'Style' },
  { id: 'settings', label: 'Settings' },
]

/** Tabs as WAI-ARIA describes them: arrow keys move between tabs, Tab moves into the panel. */
function Tabs({
  tabs,
  current,
  onChange,
  children,
}: {
  tabs: readonly { id: Tab; label: string }[]
  current: Tab
  onChange: (tab: Tab) => void
  children: ReactNode
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    const at = tabs.findIndex((tab) => tab.id === current)
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    let next = at
    if (step !== 0) next = (at + step + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    // The builder's own arrow-key shortcuts are for the page, not here.
    event.stopPropagation()
    const tab = tabs[next]
    if (!tab) return
    onChange(tab.id)
    list.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${id}-${tab.id}`)}`)?.focus()
  }
  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label="Element settings"
        className="tabs tabs-box tabs-xs"
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`${id}-${tab.id}`}
            type="button"
            role="tab"
            className={`tab ${current === tab.id ? 'tab-active' : ''}`}
            aria-selected={current === tab.id}
            aria-controls={`${id}-panel`}
            tabIndex={current === tab.id ? 0 : -1}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${current}`}
        className="flex flex-col gap-3"
      >
        {children}
      </div>
    </>
  )
}

/** What can be done to the elements picked. Shortcuts do the same, as their titles say. */
function Actions({ single }: { single: boolean }) {
  const { change, commands, clipboard, selectedId, editable } = useBuilder()
  const move = (by: -1 | 1) =>
    change((current) => {
      const at = selectedId ? pathOf(current, selectedId) : null
      return at ? (nudge(current, at, by) ?? current) : current
    })
  const copiedDesign = clipboard?.[0] ? designOf(clipboard[0].attrs) : null
  const buttons: { label: string; title: string; run: () => void; disabled?: boolean }[] = [
    ...(single
      ? [
          { label: 'Move up', title: 'Alt+Up', run: () => move(-1), disabled: !editable },
          { label: 'Move down', title: 'Alt+Down', run: () => move(1), disabled: !editable },
        ]
      : []),
    { label: 'Duplicate', title: 'Ctrl+D', run: commands.duplicate, disabled: !editable },
    { label: 'Copy', title: 'Ctrl+C, to paste here or on another page', run: commands.copy },
    {
      label: 'Paste',
      title: 'Ctrl+V: after what’s picked',
      run: commands.paste,
      disabled: !editable || !clipboard,
    },
    {
      label: 'Paste style',
      title: 'Ctrl+Alt+V: the copied element’s styles, onto what’s picked',
      run: commands.pasteStyle,
      disabled: !editable || !copiedDesign,
    },
    { label: 'Delete', title: 'Delete', run: commands.remove, disabled: !editable },
  ]
  return (
    <div className="flex flex-wrap gap-1 border-t border-base-300 pt-3">
      {buttons.map((action) => (
        <button
          key={action.label}
          type="button"
          title={action.title}
          disabled={action.disabled}
          className={`btn btn-xs ${action.label === 'Delete' ? 'btn-error btn-outline' : ''}`}
          onClick={action.run}
        >
          {action.label}
        </button>
      ))}
      <SaveAsSection />
    </div>
  )
}

/** The picked element's settings, its place in the page, and what can be done with it. */
export function Inspector({ doc }: { doc: AstDoc }) {
  const { selectedId, selectedIds, select, editable } = useBuilder()
  const [tab, setTab] = useState<Tab>('content')
  const path = selectedId ? pathOf(doc, selectedId) : null
  const node = path && path.length > 0 ? (nodeAt(doc, path) as AstNode) : null
  const picked = outermostPaths(doc, selectedIds).map((each) => nodeAt(doc, each) as AstNode)

  if (picked.length > 1) {
    const current = tab === 'content' ? 'style' : tab
    return (
      <section aria-label="Element settings" className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">{picked.length} elements picked</h2>
        <ul className="text-xs opacity-70">
          {picked.map((each) => (
            <li key={idOf(each)}>{labelOf(each)}</li>
          ))}
        </ul>
        {/* The tabs stay usable read-only, to look at each; what's in them doesn't. */}
        <Tabs tabs={TABS.slice(1)} current={current} onChange={setTab}>
          <fieldset disabled={!editable} className="flex flex-col gap-3">
            <legend className="sr-only">Settings for the elements picked</legend>
            {current === 'style' ? <StylePanel nodes={picked} /> : <OtherSettings nodes={picked} />}
          </fieldset>
        </Tabs>
        <Actions single={false} />
        <button
          type="button"
          className="btn btn-xs btn-ghost self-start"
          onClick={() => select(null)}
        >
          Pick none
        </button>
      </section>
    )
  }

  if (!node || !path) {
    return (
      <section aria-label="Element settings" className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Settings</h2>
        <p className="text-xs opacity-70">
          Select something on the page to change it. Drag elements from the left onto the page, or
          click one to add it. Shift- or Ctrl-click to pick more than one.
        </p>
      </section>
    )
  }

  // Its place in the page, outermost first, each selectable.
  const trail: { id: string; label: string }[] = []
  for (let depth = 1; depth <= path.length; depth += 1) {
    const ancestor = nodeAt(doc, path.slice(0, depth)) as AstNode
    trail.push({ id: idOf(ancestor), label: labelOf(ancestor) })
  }
  const id = idOf(node)

  return (
    <section aria-label="Element settings" className="flex flex-col gap-3">
      <nav aria-label="Selected element’s place" className="breadcrumbs py-0 text-xs">
        <ul>
          {trail.map((step) => (
            <li key={step.id}>
              <button
                type="button"
                className={step.id === id ? 'font-semibold' : 'link'}
                aria-current={step.id === id ? 'true' : undefined}
                onClick={() => select(step.id)}
              >
                {step.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <h2 className="text-sm font-semibold">{labelOf(node)}</h2>
      <Tabs tabs={TABS} current={tab} onChange={setTab}>
        <fieldset disabled={!editable} className="flex flex-col gap-3">
          <legend className="sr-only">{labelOf(node)} settings</legend>
          {tab === 'content' ? <SettingsFor node={node} path={path} /> : null}
          {tab === 'style' ? (
            <>
              {node.type === 'section' ? <SectionLook key={id} node={node} /> : null}
              <StylePanel nodes={[node]} />
            </>
          ) : null}
          {tab === 'settings' ? <OtherSettings nodes={[node]} /> : null}
        </fieldset>
      </Tabs>
      <Actions single />
    </section>
  )
}

/** The settings, keyed by the element, so moving between elements starts each form afresh. */
function SettingsFor({ node, path }: { node: AstNode; path: Path }): ReactNode {
  const { select } = useBuilder()
  if (node.type === 'column') {
    return (
      <p className="text-xs opacity-70">
        A column’s width is set with its row. <ParentLink path={path} onSelect={select} />
      </p>
    )
  }
  return <ContentSettings key={idOf(node)} node={node} />
}

function ParentLink({ path, onSelect }: { path: Path; onSelect: (id: string) => void }) {
  const { doc } = useBuilder()
  const parent = nodeAt(doc, path.slice(0, -1))
  if (!parent || path.length < 2) return null
  return (
    <button type="button" className="link" onClick={() => onSelect(idOf(parent))}>
      Select the row
    </button>
  )
}
