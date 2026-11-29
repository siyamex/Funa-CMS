import type { ThemeStyle } from '@funa-cms/core-sdk'

const SWISS =
  '"Helvetica Neue", Helvetica, Arial, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'
const DIDONE =
  'Didot, "Bodoni 72", "Bodoni MT", "Noto Serif Display", Georgia, "Noto Naskh Arabic", serif'
const SYSTEM =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", sans-serif'

/** Folio's palettes: quiet backgrounds, so the work is what stands out. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'paper',
      label: 'Paper',
      colors: {
        background: '#f7f5f0',
        text: '#111111',
        muted: '#6b6760',
        surface: '#ebe7de',
        border: '#d9d4c8',
        accent: '#111111',
        onAccent: '#f7f5f0',
        contrast: '#111111',
        onContrast: '#f7f5f0',
      },
      dark: {
        background: '#121211',
        text: '#ededea',
        muted: '#9d9a93',
        surface: '#1c1c1a',
        border: '#2f2e2b',
        accent: '#ededea',
        onAccent: '#121211',
        contrast: '#ededea',
        onContrast: '#121211',
      },
    },
    {
      id: 'ink',
      label: 'Ink',
      colors: {
        background: '#101114',
        text: '#f1f1f3',
        muted: '#9a9ca6',
        surface: '#1a1c21',
        border: '#2c2f37',
        accent: '#ffd166',
        onAccent: '#1d1600',
        contrast: '#f1f1f3',
        onContrast: '#101114',
      },
    },
    {
      id: 'clay',
      label: 'Clay',
      colors: {
        background: '#faf6f2',
        text: '#2a1b14',
        muted: '#7a6457',
        surface: '#f1e6dc',
        border: '#e2d2c3',
        accent: '#b4532a',
        onAccent: '#ffffff',
        contrast: '#2a1b14',
        onContrast: '#faf6f2',
      },
      dark: {
        background: '#17110d',
        text: '#f2e7de',
        muted: '#b39d8d',
        surface: '#221812',
        border: '#3a2a20',
        accent: '#f08a5d',
        onAccent: '#2b0f03',
        contrast: '#f2e7de',
        onContrast: '#17110d',
      },
    },
    {
      id: 'mint',
      label: 'Mint',
      colors: {
        background: '#f4faf7',
        text: '#0f2a22',
        muted: '#557068',
        surface: '#e2f2ea',
        border: '#c8e2d6',
        accent: '#0f766e',
        onAccent: '#ffffff',
        contrast: '#0f2a22',
        onContrast: '#f4faf7',
      },
      dark: {
        background: '#0c1714',
        text: '#e1f0ea',
        muted: '#93b0a6',
        surface: '#13221e',
        border: '#24392f',
        accent: '#5eead4',
        onAccent: '#032622',
        contrast: '#e1f0ea',
        onContrast: '#0c1714',
      },
    },
  ],
  fonts: [
    { id: 'swiss', label: 'Swiss', heading: SWISS, body: SWISS },
    { id: 'mono', label: 'Typewriter headings', heading: MONO, body: SYSTEM },
    { id: 'didone', label: 'Fashion serif headings', heading: DIDONE, body: SWISS },
  ],
}
