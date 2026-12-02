import type { AstDoc, Capability, PostStatus } from '@funa-cms/shared'
import type { ComponentType } from 'react'
import { RegistrationError } from './errors'

/** What a fill in the post editor can read of the post, as it stands unsaved, and change of its own. */
export interface EditorDocument {
  title: string
  status: PostStatus
  contentAst: AstDoc
  meta: Readonly<Record<string, unknown>>
  /** Whether the person editing may change this post. */
  canEdit: boolean
  /**
   * Sets one field of the post's `meta`, saved with the post as everything else in the editor is.
   * For a plugin's own fields: `seo` and `css` belong to core and are refused, and the server checks
   * the value against the schema the plugin registered. Undefined removes the field.
   */
  setMeta(key: string, value: unknown): void
}

export interface EditorSlotProps {
  /** Null until a new post is first saved. */
  postId: string | null
  postType: string
  document: EditorDocument
}

/** What a plugin block's settings panel in the page builder is given. */
export interface BlockSettingsProps {
  /** The block's settings, without `design`, which the builder's Style tab keeps. */
  attrs: Readonly<Record<string, unknown>>
  /** Changes some settings; undefined removes one. Each change is a step to undo. */
  setAttrs(changes: Record<string, unknown>): void
  editable: boolean
}

/** A plugin block, as the page builder offers it. */
export interface BlockEditorMeta {
  /** The block's type, `<plugin>:<name>`, as the plugin's server half registered it. */
  type: string
  label: string
  /** A few words under the label in the palette. */
  hint?: string
  /** The settings a new one starts with. */
  create?: () => Record<string, unknown>
}

type NoProps = Record<never, never>

/**
 * The injection points of the admin, with the props each fill receives and the metadata it must
 * declare. Plugins that render their own slots can add to this through declaration merging:
 *
 *   declare module '@funa-cms/core-sdk/admin' {
 *     interface SlotMap {
 *       'forms:fieldTypes': { props: { formId: string }; meta: NoMeta }
 *     }
 *   }
 */
export interface SlotMap {
  'editor:sidebar': { props: EditorSlotProps; meta: { title: string } }
  'editor:toolbar': { props: EditorSlotProps; meta: NoProps }
  'dashboard:widgets': { props: NoProps; meta: { title: string } }
  'settings:tabs': { props: NoProps; meta: { label: string } }
  /**
   * A plugin's block in the page builder: the fill's component is its settings panel. It's offered
   * only while the server has the same type registered, and only for the plugin's own types.
   */
  'builder:blocks': { props: BlockSettingsProps; meta: BlockEditorMeta }
}

export type NoMeta = NoProps
export type SlotName = keyof SlotMap & string
export type SlotProps<K extends SlotName> = SlotMap[K] extends { props: infer P } ? P : never
export type SlotMeta<K extends SlotName> = SlotMap[K] extends { meta: infer M } ? M : never

export type FillDefinition<K extends SlotName> = {
  /** Unique within the slot and plugin. Used as the React key, so keep it stable. */
  id: string
  component: ComponentType<SlotProps<K>>
  /** Lower renders first. Equal values keep registration order. Default 10. */
  order?: number
  /**
   * Hides the fill from roles without this capability. This only tidies the UI. Anything a fill does
   * must still be authorized by the API.
   */
  capability?: Capability
  /** Decides from the slot's props whether to show, for example only on one post type. */
  when?: (props: SlotProps<K>) => boolean
} & (NoProps extends SlotMeta<K> ? { meta?: SlotMeta<K> } : { meta: SlotMeta<K> })

export interface StoredFill {
  key: string
  plugin: string | null
  order: number
  sequence: number
  component: ComponentType<never>
  capability: Capability | undefined
  when: ((props: never) => boolean) | undefined
  meta: unknown
}

const NO_FILLS: readonly StoredFill[] = Object.freeze([])

export interface SlotApi {
  addFill<K extends SlotName>(slot: K, fill: FillDefinition<K>): () => void
}

export interface SlotRegistry extends SlotApi {
  /** A stable array that only changes identity when the slot changes, as React's store hook needs. */
  getFills(slot: string): readonly StoredFill[]
  subscribe(slot: string, listener: () => void): () => void
  scoped(owner: string): { api: SlotApi; close(): void }
}

export function createSlotRegistry(): SlotRegistry {
  const fills = new Map<string, readonly StoredFill[]>()
  const listeners = new Map<string, Set<() => void>>()
  let sequence = 0

  const notify = (slot: string) => {
    for (const listener of listeners.get(slot) ?? []) listener()
  }

  const remove = (slot: string, match: (fill: StoredFill) => boolean) => {
    const current = fills.get(slot) ?? NO_FILLS
    const next = current.filter((fill) => !match(fill))
    if (next.length === current.length) return
    fills.set(slot, next)
    notify(slot)
  }

  const createApi = (owner: string | null, isClosed: () => boolean): SlotApi => ({
    addFill(slot, fill) {
      if (isClosed()) throw new RegistrationError(`Plugin "${owner}" is no longer active`)
      const key = `${owner ?? 'core'}:${fill.id}`
      const current = fills.get(slot) ?? NO_FILLS
      if (current.some((existing) => existing.key === key)) {
        throw new RegistrationError(`Fill "${key}" is already registered in slot "${slot}"`)
      }
      sequence += 1
      const stored: StoredFill = {
        key,
        plugin: owner,
        order: fill.order ?? 10,
        sequence,
        component: fill.component as ComponentType<never>,
        capability: fill.capability,
        when: fill.when as StoredFill['when'],
        meta: fill.meta,
      }
      fills.set(
        slot,
        [...current, stored].sort((a, b) => a.order - b.order || a.sequence - b.sequence),
      )
      notify(slot)
      return () => remove(slot, (existing) => existing === stored)
    },
  })

  return {
    ...createApi(null, () => false),
    getFills: (slot) => fills.get(slot) ?? NO_FILLS,
    subscribe(slot, listener) {
      const set = listeners.get(slot) ?? new Set()
      set.add(listener)
      listeners.set(slot, set)
      return () => set.delete(listener)
    },
    scoped(owner) {
      let closed = false
      return {
        api: createApi(owner, () => closed),
        close() {
          closed = true
          for (const slot of fills.keys()) remove(slot, (fill) => fill.plugin === owner)
        },
      }
    },
  }
}

/**
 * Calls the site's API as the person signed in, as the admin itself does: `path` is the API's, such as
 * `/api/settings/plugins.active`. The server still checks every request against their role.
 */
export type AdminRequest = (path: string, init?: RequestInit) => Promise<Response>

export interface AdminPluginContext {
  slug: string
  slots: SlotApi
  request: AdminRequest
}

/** The browser half of a plugin. Kept apart from `definePlugin` so servers never load React code. */
export interface AdminPluginDefinition {
  slug: string
  setup(context: AdminPluginContext): void
}

export const defineAdminPlugin = (plugin: AdminPluginDefinition): AdminPluginDefinition => plugin

export interface AdminPluginFailure {
  slug: string
  message: string
}

/**
 * Sets up the admin half of each active plugin. A plugin that throws is rolled back and reported, so
 * the admin stays usable, not least so the site owner can disable the plugin that broke it.
 */
export function loadAdminPlugins(
  plugins: readonly AdminPluginDefinition[],
  registry: SlotRegistry,
  request: AdminRequest = () =>
    Promise.reject(new Error('This admin gives plugins no way to call the API')),
): AdminPluginFailure[] {
  const failures: AdminPluginFailure[] = []
  for (const plugin of plugins) {
    const scoped = registry.scoped(plugin.slug)
    try {
      plugin.setup({ slug: plugin.slug, slots: scoped.api, request })
    } catch (error) {
      scoped.close()
      failures.push({
        slug: plugin.slug,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return failures
}
