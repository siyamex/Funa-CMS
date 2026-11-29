import { useDraggable } from '@dnd-kit/core'
import type { BlockSettingsProps } from '@funa-cms/core-sdk/admin'
import { useFills } from '@funa-cms/core-sdk/react'
import { type AstNode, isPluginBlockType } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiRequestError, call, describeError } from '../api'
import { useAdmin } from '../context'
import { canonicalJson } from '../editor/draft'
import { rememberPluginLabels, useBuilder } from './context'
import { idOf, pathOf, setAttrs } from './model'

/**
 * Plugins' blocks in the page builder. A plugin's browser half offers each through the
 * `builder:blocks` slot, with its settings panel; its server half registers the same type and draws it.
 * One is offered only while both halves are active, and only for the plugin's own types, so a plugin
 * can't pass itself off as another. The canvas shows the server's drawing, exactly as the site will.
 */

export interface PluginBlockEntry {
  type: string
  label: string
  hint: string
  plugin: string
  make: () => AstNode
}

const NO_SETTINGS: BlockSettingsProps = { attrs: {}, setAttrs: () => {}, editable: false }

/** The block types the server can draw, from its active plugins. */
export function useServerBlocks() {
  const { api } = useAdmin()
  return useQuery({
    queryKey: ['blocks'],
    queryFn: async () => (await call(api.client.api.blocks.$get())).items,
    staleTime: 60_000,
  })
}

/** The plugin blocks the builder can offer: on both halves, and each the plugin's own. */
export function usePluginBlocks(): PluginBlockEntry[] {
  const fills = useFills('builder:blocks', NO_SETTINGS)
  const server = useServerBlocks()
  const drawn = new Set((server.data ?? []).map((block) => block.type))
  const entries: PluginBlockEntry[] = []
  const seen = new Set<string>()
  for (const fill of fills) {
    const { type, label, hint, create } = fill.meta
    if (!fill.plugin || typeof type !== 'string' || !isPluginBlockType(type)) continue
    if (!type.startsWith(`${fill.plugin}:`) || !drawn.has(type) || seen.has(type)) continue
    seen.add(type)
    entries.push({
      type,
      label: typeof label === 'string' && label.trim() !== '' ? label : type,
      hint: typeof hint === 'string' ? hint : '',
      plugin: fill.plugin,
      make: () => {
        let attrs: Record<string, unknown> = {}
        try {
          const made = create?.()
          if (made && typeof made === 'object') attrs = { ...made }
        } catch (error) {
          console.error(`[plugin:${fill.plugin}] Making a new “${type}” failed`, error)
        }
        delete attrs['design']
        return { type, attrs }
      },
    })
  }
  rememberPluginLabels(entries)
  return entries
}

function PluginPaletteItem({ entry }: { entry: PluginBlockEntry }) {
  const { editable, insert } = useBuilder()
  const draggable = useDraggable({
    id: `plugin:${entry.type}`,
    data: { make: entry.make, label: entry.label },
    disabled: !editable,
  })
  return (
    <button
      ref={draggable.setNodeRef}
      type="button"
      className="builder-palette-item"
      title={`${entry.hint || entry.label}. Drag onto the page, or click to add after what’s selected.`}
      disabled={!editable}
      {...draggable.attributes}
      {...draggable.listeners}
      onClick={() => insert([entry.make()])}
    >
      <span className="font-medium">{entry.label}</span>
      {entry.hint ? <span className="text-xs opacity-60">{entry.hint}</span> : null}
    </button>
  )
}

/** The palette's blocks from plugins, when there are any. */
export function PluginPalette() {
  const entries = usePluginBlocks()
  if (entries.length === 0) return null
  return (
    <>
      <h3 className="text-xs font-medium opacity-70">From plugins</h3>
      <div className="grid grid-cols-2 gap-1.5">
        {entries.map((entry) => (
          <PluginPaletteItem key={entry.type} entry={entry} />
        ))}
      </div>
    </>
  )
}

/** A value that settles a moment after it stops changing, so typing doesn't send a request per key. */
function useSettled<T>(value: T, delayMs = 250): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}

/** A plugin block on the canvas, drawn by the server as the site will draw it. */
export function PluginBlockCanvas({ node }: { node: AstNode }) {
  const { api } = useAdmin()
  const { device } = useBuilder()
  const attrs = useSettled(canonicalJson(node.attrs ?? {}))
  const preview = useQuery({
    queryKey: ['block-preview', node.type, attrs, device],
    queryFn: async () =>
      call(
        api.client.api.blocks.preview.$post({
          json: { type: node.type, attrs: JSON.parse(attrs) as Record<string, unknown>, device },
        }),
      ),
    retry: (count, error) =>
      !(error instanceof ApiRequestError && error.status === 404) && count < 2,
    placeholderData: (previous) => previous,
  })
  if (preview.error instanceof ApiRequestError && preview.error.status === 404) {
    return (
      <p className="builder-placeholder">
        {node.type}: its plugin isn’t active, so the site doesn’t show it. It’s kept as it is.
      </p>
    )
  }
  if (preview.error) {
    return <p className="builder-placeholder">{describeError(preview.error)}</p>
  }
  if (!preview.data) return <p className="builder-placeholder">Drawing it…</p>
  return (
    <>
      {preview.data.problem ? (
        <p className="builder-placeholder" role="status">
          The site won’t show it until its settings are fixed: {preview.data.problem}
        </p>
      ) : null}
      {preview.data.html === '' && !preview.data.problem ? (
        <p className="builder-placeholder">Nothing to show yet.</p>
      ) : (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: drawn by the server, by an installed plugin's own code, which the admin's content security policy keeps from running scripts here.
        <div dangerouslySetInnerHTML={{ __html: preview.data.html }} />
      )}
    </>
  )
}

/** A plugin block's settings: the panel its plugin gives, inside the plugin's error boundary. */
export function PluginBlockSettings({ node }: { node: AstNode }) {
  const { change, editable } = useBuilder()
  const id = idOf(node)
  const { design: _design, ...attrs } = node.attrs ?? {}
  const props: BlockSettingsProps = {
    attrs,
    editable,
    setAttrs: (changes) => {
      const { design: _ignored, ...allowed } = changes
      change((doc) => {
        const at = pathOf(doc, id)
        return at ? setAttrs(doc, at, allowed) : doc
      }, `attrs:${id}`)
    },
  }
  const fills = useFills('builder:blocks', props)
  const own = fills.find(
    (fill) =>
      fill.meta.type === node.type && fill.plugin && node.type.startsWith(`${fill.plugin}:`),
  )
  if (!own) {
    return (
      <p className="text-xs opacity-70">
        Its plugin isn’t active in the admin, so its settings can’t be changed here. It’s kept as it
        is.
      </p>
    )
  }
  return <div className="flex flex-col gap-3">{own.element}</div>
}
