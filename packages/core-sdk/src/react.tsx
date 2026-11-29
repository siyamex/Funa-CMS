import { type Actor, can } from '@funa-cms/shared'
import {
  Component,
  type ComponentType,
  createContext,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react'
import type { SlotMeta, SlotName, SlotProps, SlotRegistry, StoredFill } from './admin'

export interface FillError {
  slot: string
  fill: string
  plugin: string | null
  error: unknown
}

interface SlotContextValue {
  registry: SlotRegistry
  actor: Actor | null
  onError: (failure: FillError) => void
}

const SlotContext = createContext<SlotContextValue | null>(null)

export interface SlotProviderProps {
  registry: SlotRegistry
  /** The signed-in user, used to hide fills that require a capability they lack. */
  actor: Actor | null
  /** Called when a fill throws. Defaults to `console.error`. */
  onError?: (failure: FillError) => void
  children: ReactNode
}

const logFillError = (failure: FillError) => {
  console.error(`[slot:${failure.slot}] Fill "${failure.fill}" failed`, failure.error)
}

export function SlotProvider({
  registry,
  actor,
  onError = logFillError,
  children,
}: SlotProviderProps) {
  const value = useMemo(() => ({ registry, actor, onError }), [registry, actor, onError])
  return <SlotContext.Provider value={value}>{children}</SlotContext.Provider>
}

const sameProps = (a: object, b: object): boolean => {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key])
  )
}

interface FillBoundaryProps {
  slot: string
  fill: StoredFill
  slotProps: object
  onError: (failure: FillError) => void
  children: ReactNode
}

/**
 * Stops a crashing plugin panel from taking down the admin around it. Tries again when the slot's
 * props change, since a fill often fails only for one particular post.
 */
class FillBoundary extends Component<FillBoundaryProps, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch(error: unknown, _info: ErrorInfo) {
    const { slot, fill, onError } = this.props
    onError({ slot, fill: fill.key, plugin: fill.plugin, error })
  }

  override componentDidUpdate(previous: FillBoundaryProps) {
    if (this.state.failed && !sameProps(previous.slotProps, this.props.slotProps)) {
      this.setState({ failed: false })
    }
  }

  override render() {
    return this.state.failed ? null : this.props.children
  }
}

export interface ResolvedFill<K extends SlotName> {
  key: string
  plugin: string | null
  meta: SlotMeta<K>
  /** The fill's component, rendered inside an error boundary. */
  element: ReactElement
}

const NO_PROPS = {}

/** The fills the current user should see in a slot. For slots that lay out their own UI, such as tabs. */
export function useFills<K extends SlotName>(
  slot: K,
  props: SlotProps<K> = NO_PROPS as SlotProps<K>,
): ResolvedFill<K>[] {
  const context = useContext(SlotContext)
  if (!context) throw new Error(`<Slot name="${slot}"> must be rendered inside <SlotProvider>`)
  const { registry, actor, onError } = context

  const subscribe = useCallback(
    (listener: () => void) => registry.subscribe(slot, listener),
    [registry, slot],
  )
  const getSnapshot = useCallback(() => registry.getFills(slot), [registry, slot])
  const fills = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const resolved: ResolvedFill<K>[] = []
  for (const fill of fills) {
    if (fill.capability && !(actor && can(actor.role, fill.capability))) continue
    try {
      if (fill.when && !(fill.when as (props: SlotProps<K>) => boolean)(props)) continue
    } catch (error) {
      // `when` runs during this render, outside any fill's boundary, so it is guarded here.
      onError({ slot, fill: fill.key, plugin: fill.plugin, error })
      continue
    }
    const FillComponent = fill.component as ComponentType<object>
    resolved.push({
      key: fill.key,
      plugin: fill.plugin,
      meta: (fill.meta ?? {}) as SlotMeta<K>,
      element: (
        <FillBoundary
          key={fill.key}
          slot={slot}
          fill={fill}
          slotProps={props as object}
          onError={onError}
        >
          <FillComponent {...(props as object)} />
        </FillBoundary>
      ),
    })
  }
  return resolved
}

type NoRequiredProps<K extends SlotName> =
  Record<never, never> extends SlotProps<K> ? { props?: SlotProps<K> } : { props: SlotProps<K> }

export type SlotComponentProps<K extends SlotName> = {
  name: K
  /** Custom layout for the fills. By default they render one after another. */
  children?: (fills: ResolvedFill<K>[]) => ReactNode
} & NoRequiredProps<K>

/** An injection point. Renders what plugins have registered for `name`, nothing if there are none. */
export function Slot<K extends SlotName>(allProps: SlotComponentProps<K>) {
  const { name, children, props } = allProps as SlotComponentProps<K> & { props?: SlotProps<K> }
  const fills = useFills(name, props)
  if (children) return <>{children(fills)}</>
  return <>{fills.map((fill) => fill.element)}</>
}
