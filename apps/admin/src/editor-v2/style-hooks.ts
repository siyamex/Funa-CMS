import {
  type DesignProperty,
  inheritedDesign,
  levelOf,
  stylesOf as readStyles,
  resolveDesign,
} from '@funa-cms/shared'
import { useEditor, useEditorStore } from './context'

/**
 * One style of an element on the device being designed for: what applies (its own, or what it inherits
 * from a wider device), whether it has its own, and how to set or clear it. A change is for this device
 * alone: on a phone it leaves desktop as it was.
 */
export function useStyle(id: string, property: DesignProperty) {
  const store = useEditorStore()
  const device = useEditor((state) => state.device)
  const value = useEditor((state) => {
    const node = state.model.nodes[id]
    return (node ? resolveDesign(readStyles(node), state.device)[property] : undefined) ?? ''
  })
  const own = useEditor((state) => {
    const node = state.model.nodes[id]
    const design = node ? readStyles(node) : null
    return design?.[levelOf(state.device)]?.[property] ?? ''
  })
  const inherited = useEditor((state) => {
    const node = state.model.nodes[id]
    return (node ? inheritedDesign(readStyles(node), state.device)[property] : undefined) ?? ''
  })
  const set = (next: string | undefined) =>
    store.getState().setStyles(id, device, { [property]: next })
  const reset = () => set(undefined)
  return {
    device,
    value,
    own,
    inherited,
    set,
    reset,
    /** For a field's dot and Reset button: nothing on desktop, which has nothing to inherit. */
    override: device === 'desktop' ? undefined : { own: own !== '', onReset: reset },
  }
}

/** One style an element has while the pointer is over it. */
export function useHoverStyle(id: string, property: DesignProperty) {
  const store = useEditorStore()
  const value = useEditor((state) => {
    const hovered = (
      state.model.nodes[id]?.styles as { whenHovered?: Record<string, string> } | undefined
    )?.whenHovered
    return hovered?.[property] ?? ''
  })
  return {
    value,
    set: (next: string | undefined) => store.getState().setHover(id, { [property]: next }),
  }
}
