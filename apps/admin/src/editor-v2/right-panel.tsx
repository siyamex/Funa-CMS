import { ANCHOR, type animations, type Device, type hoverEffects } from '@funa-cms/shared'
import { ExternalLink } from 'lucide-react'
import { useId, useState } from 'react'
import { ContentTab } from './content-tab'
import { useEditor, useEditorStore } from './context'
import { ChoiceField, Group } from './controls'
import { nameOf } from './names'
import { StyleTab } from './style-tab'

const DEVICES: { id: Device; label: string }[] = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'phone', label: 'Phone' },
]

const ANIMATIONS: Record<string, string> = {
  fade: 'Fade in',
  rise: 'Rise',
  zoom: 'Grow',
  'slide-start': 'Slide in from the start',
  'slide-end': 'Slide in from the end',
  flip: 'Tip up',
}
const HOVERS: Record<string, string> = {
  lift: 'Lift with a shadow',
  grow: 'Grow a little',
  glow: 'Glow',
  brighten: 'Brighten',
}

type Tab = 'content' | 'style' | 'advanced'
const TABS: { id: Tab; label: string }[] = [
  { id: 'content', label: 'Content' },
  { id: 'style', label: 'Style' },
  { id: 'advanced', label: 'Advanced' },
]

/**
 * The editor's right side. With one element selected: its Content (what it says and how it behaves),
 * its Style (how it looks, for the device being designed for) and Advanced (where it shows, how it comes
 * into view). With nothing selected: the page.
 */
export function RightPanel({ editable }: { editable: boolean }) {
  const id = useEditor((state) => state.selection.at(-1) ?? null)
  const count = useEditor((state) => state.selection.length)
  return (
    <aside
      className="flex w-80 shrink-0 flex-col border-s border-base-content/10 bg-base-100"
      aria-label="Properties"
    >
      {id && count === 1 ? <ElementPanel id={id} editable={editable} /> : null}
      {id && count > 1 ? <ManyPanel count={count} /> : null}
      {!id ? <PagePanel /> : null}
    </aside>
  )
}

function PagePanel() {
  const total = useEditor((state) => Object.keys(state.model.nodes).length - 1)
  const sections = useEditor((state) => state.model.nodes[state.model.rootId]?.children.length ?? 0)
  return (
    <div className="flex flex-col gap-3 overflow-y-auto p-4">
      <h2 className="text-sm font-semibold">Page</h2>
      <p className="text-sm opacity-70">
        {sections} {sections === 1 ? 'section' : 'sections'}, {total}{' '}
        {total === 1 ? 'element' : 'elements'}.
      </p>
      <p className="text-sm opacity-70">
        Click anything on the page to change it, or pick it from the layers.
      </p>
      <div className="rounded-xl bg-base-200/70 p-3 text-sm">
        <p className="font-medium">The site’s colours and fonts</p>
        <p className="mt-1 text-xs opacity-70">
          They’re the theme’s, and apply to every page. Changing them opens in a new tab, so your
          work here stays open.
        </p>
        <a
          className="btn btn-sm mt-2"
          href="/admin/theme/edit?panel=styles"
          target="_blank"
          rel="noopener"
        >
          <ExternalLink size={14} aria-hidden="true" />
          Open the theme editor
        </a>
      </div>
    </div>
  )
}

function ManyPanel({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-2 p-4">
      <h2 className="text-sm font-semibold">{count} elements</h2>
      <p className="text-sm opacity-70">
        Select one to change its settings. Together they can be copied, duplicated, moved by
        dragging, or deleted.
      </p>
    </div>
  )
}

function ElementPanel({ id, editable }: { id: string; editable: boolean }) {
  const [tab, setTab] = useState<Tab>('content')
  const name = useEditor((state) => nameOf(state.model, id))
  const type = useEditor((state) => state.model.nodes[id]?.type)
  const device = useEditor((state) => state.device)
  return (
    <>
      <div className="shrink-0 border-b border-base-content/10 px-4 pt-3">
        <h2 className="text-sm font-semibold">{name}</h2>
        <p className="text-xs opacity-60">
          {type}
          {device === 'desktop' ? '' : `, on ${device}s`}
        </p>
        <div role="tablist" aria-label="Properties" className="-mx-1 mt-2 flex gap-1">
          {TABS.map(({ id: each, label }) => (
            <button
              key={each}
              type="button"
              role="tab"
              id={`ev-prop-${each}`}
              aria-selected={tab === each}
              aria-controls="ev-prop-panel"
              tabIndex={tab === each ? 0 : -1}
              onClick={() => setTab(each)}
              className={`rounded-t-lg px-3 py-1.5 text-sm font-medium ${tab === each ? 'border-b-2 border-primary text-primary' : 'opacity-70 hover:opacity-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        id="ev-prop-panel"
        role="tabpanel"
        aria-labelledby={`ev-prop-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {tab === 'content' ? <ContentTab id={id} editable={editable} /> : null}
        {tab === 'style' ? <StyleTab id={id} editable={editable} /> : null}
        {tab === 'advanced' ? <AdvancedTab id={id} editable={editable} /> : null}
      </div>
    </>
  )
}

function AdvancedTab({ id, editable }: { id: string; editable: boolean }) {
  const store = useEditorStore()
  const isSection = useEditor(
    (state) =>
      state.model.nodes[id]?.type === 'section' &&
      state.model.nodes[id]?.parentId === state.model.rootId,
  )
  const anchor = useEditor((state) => {
    const value = state.model.nodes[id]?.props['anchor']
    return typeof value === 'string' ? value : ''
  })
  const hiddenOn = useEditor((state) =>
    ((state.model.nodes[id]?.styles as { hidden?: Device[] } | undefined)?.hidden ?? []).join(),
  )
  const animation = useEditor(
    (state) =>
      (state.model.nodes[id]?.styles as { animation?: string } | undefined)?.animation ?? '',
  )
  const hover = useEditor(
    (state) => (state.model.nodes[id]?.styles as { hover?: string } | undefined)?.hover ?? '',
  )
  const anchorId = useId()
  const badAnchor = anchor !== '' && !ANCHOR.test(anchor)
  return (
    <div className="px-4 pb-6">
      <Group title="Show on">
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Show on</legend>
          {DEVICES.map((device) => (
            <label key={device.id} className="flex items-center justify-between gap-3 text-sm">
              {device.label}
              <input
                type="checkbox"
                className="toggle toggle-primary toggle-sm"
                disabled={!editable}
                checked={!hiddenOn.split(',').includes(device.id)}
                onChange={(event) =>
                  store.getState().setHidden(id, device.id, !event.target.checked)
                }
              />
            </label>
          ))}
          <p className="text-xs opacity-60">
            A hidden element stays on the page here, and can still be edited.
          </p>
        </fieldset>
      </Group>
      {isSection ? (
        <Group title="Anchor">
          <div className="flex flex-col gap-1">
            <label htmlFor={anchorId} className="text-xs font-medium">
              Link to this section as
            </label>
            <input
              id={anchorId}
              className={`input input-sm w-full ${badAnchor ? 'input-error' : ''}`}
              value={anchor}
              maxLength={64}
              placeholder="pricing"
              disabled={!editable}
              aria-invalid={badAnchor || undefined}
              onChange={(event) => {
                const value = event.target.value.toLowerCase()
                store.getState().setProps(id, { anchor: value === '' ? undefined : value })
              }}
            />
            <p className={`text-xs ${badAnchor ? 'text-error' : 'opacity-60'}`}>
              {badAnchor
                ? 'Start with a letter; then letters, digits and hyphens.'
                : `A menu can link to it as #${anchor || 'pricing'}.`}
            </p>
          </div>
        </Group>
      ) : null}
      <Group title="Motion" open={false}>
        <ChoiceField
          label="When it comes into view"
          value={animation}
          options={ANIMATIONS}
          empty="No animation"
          disabled={!editable}
          onChange={(next) =>
            store
              .getState()
              .setEffect(id, { animation: next as (typeof animations)[number] | undefined })
          }
          hint="Not for people who ask their device for less motion."
        />
        <ChoiceField
          label="Under the pointer"
          value={hover}
          options={HOVERS}
          empty="Nothing"
          disabled={!editable}
          onChange={(next) =>
            store
              .getState()
              .setEffect(id, { hover: next as (typeof hoverEffects)[number] | undefined })
          }
        />
      </Group>
    </div>
  )
}
