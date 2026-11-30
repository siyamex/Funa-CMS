import type { ThemeStyle } from '@funa-cms/core-sdk'

const SYSTEM =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const GROTESK =
  '"Helvetica Neue", "Arial Nova", Helvetica, Arial, "Noto Sans", "Noto Sans Arabic", sans-serif'
const GEOMETRIC = 'Futura, "Century Gothic", "Avenir Next", Avenir, "Noto Sans", sans-serif'
const DISPLAY = '"Didot", "Bodoni 72", "Playfair Display", Georgia, "Noto Serif Display", serif'

/** Agency's palettes: confident, high-contrast, with one vivid accent each. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'electric',
      label: 'Electric',
      colors: {
        background: '#0b0b12',
        text: '#f4f4f8',
        muted: '#a3a3b8',
        surface: '#16161f',
        border: '#2a2a38',
        accent: '#8b7bff',
        onAccent: '#0b0b12',
        contrast: '#f4f4f8',
        onContrast: '#0b0b12',
      },
    },
    {
      id: 'citrus',
      label: 'Citrus',
      colors: {
        background: '#ffffff',
        text: '#111111',
        muted: '#5f5f66',
        surface: '#f4f1ec',
        border: '#e4e0d8',
        accent: '#d9480f',
        onAccent: '#ffffff',
        contrast: '#111111',
        onContrast: '#ffffff',
      },
      dark: {
        background: '#111111',
        text: '#f5f2ed',
        muted: '#b3ada4',
        surface: '#1c1b19',
        border: '#33302b',
        accent: '#ff8a4c',
        onAccent: '#2a0d00',
        contrast: '#f5f2ed',
        onContrast: '#111111',
      },
    },
    {
      id: 'ocean',
      label: 'Ocean',
      colors: {
        background: '#f6f8ff',
        text: '#0b1533',
        muted: '#56607e',
        surface: '#e8edfc',
        border: '#d2daf3',
        accent: '#1d4ed8',
        onAccent: '#ffffff',
        contrast: '#0b1533',
        onContrast: '#f6f8ff',
      },
      dark: {
        background: '#070d22',
        text: '#e6ebfb',
        muted: '#98a3c7',
        surface: '#0f1832',
        border: '#1f2b4d',
        accent: '#7aa2ff',
        onAccent: '#04102e',
        contrast: '#e6ebfb',
        onContrast: '#070d22',
      },
    },
    {
      id: 'mono',
      label: 'Monochrome',
      colors: {
        background: '#fafafa',
        text: '#0a0a0a',
        muted: '#626262',
        surface: '#ededed',
        border: '#d9d9d9',
        accent: '#0a0a0a',
        onAccent: '#fafafa',
        contrast: '#0a0a0a',
        onContrast: '#fafafa',
      },
      dark: {
        background: '#0a0a0a',
        text: '#f2f2f2',
        muted: '#a1a1a1',
        surface: '#161616',
        border: '#2c2c2c',
        accent: '#f2f2f2',
        onAccent: '#0a0a0a',
        contrast: '#f2f2f2',
        onContrast: '#0a0a0a',
      },
    },
  ],
  fonts: [
    { id: 'grotesk', label: 'Bold grotesk', heading: GROTESK, body: SYSTEM },
    { id: 'geometric', label: 'Geometric', heading: GEOMETRIC, body: SYSTEM },
    { id: 'display', label: 'Display serif headings', heading: DISPLAY, body: SYSTEM },
  ],
}
