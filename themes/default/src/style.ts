import type { ThemeStyle } from '@funa-cms/core-sdk'

/** Font stacks from what readers' devices already have, in the scripts this theme supports. */
const SANS =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const SERIF = 'Charter, "Iowan Old Style", "Noto Serif", Georgia, "Noto Naskh Arabic", serif'

/** The default theme's palettes and fonts. The first of each is where a site starts. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'classic',
      label: 'Classic',
      colors: {
        background: '#fdfdfc',
        text: '#1d1d1f',
        muted: '#5c5c66',
        surface: '#f2f1ee',
        border: '#dddbd5',
        accent: '#1f5fbf',
        onAccent: '#ffffff',
        contrast: '#1d1d1f',
        onContrast: '#fdfdfc',
      },
      dark: {
        background: '#141416',
        text: '#ececef',
        muted: '#a3a3ad',
        surface: '#1d1d21',
        border: '#34343a',
        accent: '#8ab4ff',
        onAccent: '#0b1b33',
        contrast: '#ececef',
        onContrast: '#141416',
      },
    },
    {
      id: 'forest',
      label: 'Forest',
      colors: {
        background: '#fbfcf8',
        text: '#1b2419',
        muted: '#56604f',
        surface: '#eef2e6',
        border: '#d5dccb',
        accent: '#2f6b3a',
        onAccent: '#ffffff',
        contrast: '#1b2419',
        onContrast: '#fbfcf8',
      },
      dark: {
        background: '#121611',
        text: '#e7ecdf',
        muted: '#a3ad99',
        surface: '#1b2119',
        border: '#2f382c',
        accent: '#8fcf8a',
        onAccent: '#102010',
        contrast: '#e7ecdf',
        onContrast: '#121611',
      },
    },
    {
      id: 'plum',
      label: 'Plum',
      colors: {
        background: '#fdfbfd',
        text: '#261a26',
        muted: '#6a5a69',
        surface: '#f4edf3',
        border: '#e2d5e1',
        accent: '#7b2d7a',
        onAccent: '#ffffff',
        contrast: '#261a26',
        onContrast: '#fdfbfd',
      },
      dark: {
        background: '#161116',
        text: '#efe6ee',
        muted: '#b2a2b1',
        surface: '#211921',
        border: '#3a2d39',
        accent: '#e3a6e0',
        onAccent: '#2a0f29',
        contrast: '#efe6ee',
        onContrast: '#161116',
      },
    },
  ],
  fonts: [
    { id: 'classic', label: 'Sans headings, serif reading', heading: SANS, body: SERIF },
    { id: 'sans', label: 'Sans throughout', heading: SANS, body: SANS },
    { id: 'serif', label: 'Serif throughout', heading: SERIF, body: SERIF },
  ],
}
