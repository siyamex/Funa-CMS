import { createContext, useContext } from 'react'

/**
 * What the screen needs to know about the canvas's frame while something is dragged: where it is on
 * the screen, how far it's zoomed, and its document. The canvas keeps it up to date; nothing else
 * touches the frame.
 */
export interface CanvasBridge {
  frame: HTMLIFrameElement | null
  zoom: number
  rtl: boolean
}

export const CanvasBridgeContext = createContext<{ current: CanvasBridge }>({
  current: { frame: null, zoom: 1, rtl: false },
})

export const useCanvasBridge = () => useContext(CanvasBridgeContext)
