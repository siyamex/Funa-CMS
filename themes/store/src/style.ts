import type { ThemeStyle } from '@funa-cms/core-sdk'

const SYSTEM =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const GROTESK =
  '"Avenir Next", Avenir, "Segoe UI", "Helvetica Neue", Arial, "Noto Sans", "Noto Sans Arabic", sans-serif'
const SERIF =
  '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Noto Serif", "Noto Naskh Arabic", serif'
const ROUNDED =
  '"SF Pro Rounded", "Arial Rounded MT Bold", "Nunito", "Varela Round", system-ui, sans-serif'

/** Store's palettes: calm backgrounds that let product photos lead, with one strong accent each. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'boutique',
      label: 'Boutique',
      colors: {
        background: '#fbf8f3',
        text: '#1c1917',
        muted: '#6f665d',
        surface: '#f1ebe1',
        border: '#e3d9cb',
        accent: '#b4441f',
        onAccent: '#ffffff',
        contrast: '#1c1917',
        onContrast: '#fbf8f3',
      },
      dark: {
        background: '#14110f',
        text: '#f3ede6',
        muted: '#b0a598',
        surface: '#1f1a16',
        border: '#352d26',
        accent: '#f08a5d',
        onAccent: '#2b0f03',
        contrast: '#f3ede6',
        onContrast: '#14110f',
      },
    },
    {
      id: 'fresh',
      label: 'Fresh',
      colors: {
        background: '#ffffff',
        text: '#10231a',
        muted: '#587064',
        surface: '#eef7f1',
        border: '#d5e8dc',
        accent: '#15803d',
        onAccent: '#ffffff',
        contrast: '#10231a',
        onContrast: '#ffffff',
      },
      dark: {
        background: '#0b1510',
        text: '#e3f1e8',
        muted: '#97b3a3',
        surface: '#12211a',
        border: '#22392c',
        accent: '#4ade80',
        onAccent: '#04210f',
        contrast: '#e3f1e8',
        onContrast: '#0b1510',
      },
    },
    {
      id: 'midnight',
      label: 'Midnight',
      colors: {
        background: '#0f1220',
        text: '#eef0f8',
        muted: '#a2a8c3',
        surface: '#181c2e',
        border: '#2a2f47',
        accent: '#f5c451',
        onAccent: '#1f1600',
        contrast: '#eef0f8',
        onContrast: '#0f1220',
      },
    },
    {
      id: 'blossom',
      label: 'Blossom',
      colors: {
        background: '#fff8fa',
        text: '#2b1320',
        muted: '#7c5b6b',
        surface: '#fde9f0',
        border: '#f4cfdc',
        accent: '#c2185b',
        onAccent: '#ffffff',
        contrast: '#2b1320',
        onContrast: '#fff8fa',
      },
      dark: {
        background: '#170b11',
        text: '#f8e6ee',
        muted: '#c39aac',
        surface: '#22111a',
        border: '#3d2230',
        accent: '#ff7eb3',
        onAccent: '#33051a',
        contrast: '#f8e6ee',
        onContrast: '#170b11',
      },
    },
  ],
  fonts: [
    { id: 'modern', label: 'Modern', heading: GROTESK, body: SYSTEM },
    { id: 'classic', label: 'Classic serif headings', heading: SERIF, body: SYSTEM },
    { id: 'friendly', label: 'Friendly rounded', heading: ROUNDED, body: SYSTEM },
  ],
}
