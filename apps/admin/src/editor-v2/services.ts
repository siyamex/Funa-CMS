import { createContext, useContext } from 'react'

/** What the panels ask of the editor around them, beyond the page itself. */
export interface PanelServices {
  /**
   * Opens the media library to choose a picture for a setting of an element: where the address goes, and
   * where the library's id for it goes, so a resized copy can be used on the site.
   */
  choosePicture: (id: string, keys: { src: string; mediaId: string }) => void
  /** Whether this person may write HTML code, which runs on the site as written. */
  canWriteCode: boolean
}

export const PanelServicesContext = createContext<PanelServices>({
  choosePicture: () => {},
  canWriteCode: false,
})

export const usePanelServices = () => useContext(PanelServicesContext)
