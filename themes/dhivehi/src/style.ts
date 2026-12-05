import type { ThemeStyle } from '@funa-cms/core-sdk'

/*
 * Thaana fonts. Noto Sans Thaana comes with the theme, so every reader sees it. Faruma and MV
 * Faseyha are what most Maldivian computers have; a pairing that names them uses them where they're
 * installed, and Noto Sans Thaana where they aren't. MV Boli is Windows' own, the last resort.
 */
const NOTO =
  '"Noto Sans Thaana Variable", "Noto Sans Thaana", Faruma, "MV Faseyha", "MV Boli", system-ui, sans-serif'
const FARUMA =
  'Faruma, "MV Faseyha", "Noto Sans Thaana Variable", "Noto Sans Thaana", "MV Boli", system-ui, sans-serif'
const FASEYHA =
  '"MV Faseyha", Faruma, "Noto Sans Thaana Variable", "Noto Sans Thaana", "MV Boli", system-ui, sans-serif'

/** The Dhivehi theme's palettes: the ocean, the flag, and ink on paper. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'ocean',
      label: 'Ocean',
      colors: {
        background: '#ffffff',
        text: '#0f1d24',
        muted: '#4f626b',
        surface: '#eef6f8',
        border: '#d3e3e8',
        accent: '#006d8f',
        onAccent: '#ffffff',
        contrast: '#062a36',
        onContrast: '#ffffff',
      },
      dark: {
        background: '#07161c',
        text: '#e3eef1',
        muted: '#9db3bb',
        surface: '#0e232b',
        border: '#1f3a44',
        accent: '#5ccbea',
        onAccent: '#032029',
        contrast: '#e3eef1',
        onContrast: '#07161c',
      },
    },
    {
      id: 'flag',
      label: 'Flag',
      colors: {
        background: '#ffffff',
        text: '#16130f',
        muted: '#5d5751',
        surface: '#f1f6f2',
        border: '#dde6df',
        accent: '#c8102e',
        onAccent: '#ffffff',
        contrast: '#00563b',
        onContrast: '#ffffff',
      },
      dark: {
        background: '#0f1210',
        text: '#ecefec',
        muted: '#a6ada7',
        surface: '#171d19',
        border: '#2c352f',
        accent: '#ff6b7f',
        onAccent: '#2b0007',
        contrast: '#6fd6a5',
        onContrast: '#06150e',
      },
    },
    {
      id: 'ink',
      label: 'Ink',
      colors: {
        background: '#fbfaf7',
        text: '#141414',
        muted: '#5c5c5c',
        surface: '#f1efe9',
        border: '#dedbd3',
        accent: '#9a5b00',
        onAccent: '#ffffff',
        contrast: '#141414',
        onContrast: '#fbfaf7',
      },
      dark: {
        background: '#121212',
        text: '#ececec',
        muted: '#a3a3a3',
        surface: '#1b1b1b',
        border: '#333333',
        accent: '#f2b04e',
        onAccent: '#241500',
        contrast: '#ececec',
        onContrast: '#121212',
      },
    },
  ],
  fonts: [
    { id: 'noto', label: 'Noto Sans Thaana', heading: NOTO, body: NOTO },
    { id: 'faruma', label: 'Faruma, where installed', heading: FARUMA, body: FARUMA },
    { id: 'faseyha', label: 'MV Faseyha headlines', heading: FASEYHA, body: NOTO },
  ],
}
