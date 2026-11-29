import type { ThemeStyle } from '@funa-cms/core-sdk'

const SANS =
  '"Avenir Next", Avenir, "Segoe UI", system-ui, -apple-system, Roboto, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const GEOMETRIC =
  '"Century Gothic", Futura, "Trebuchet MS", "Segoe UI", system-ui, "Noto Sans", "Noto Sans Arabic", sans-serif'
const SERIF = 'Georgia, "Iowan Old Style", "Noto Serif", "Noto Naskh Arabic", serif'

/** Harbor's palettes: clear, confident colours for a business, each with a dark version. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'harbor',
      label: 'Harbor',
      colors: {
        background: '#ffffff',
        text: '#14213d',
        muted: '#55607a',
        surface: '#eef3f8',
        border: '#d6dee8',
        accent: '#0a7d8c',
        onAccent: '#ffffff',
        contrast: '#14213d',
        onContrast: '#f4f7fb',
      },
      dark: {
        background: '#0d1526',
        text: '#e6ecf5',
        muted: '#9aa7bd',
        surface: '#16213a',
        border: '#2a3754',
        accent: '#4fd1c5',
        onAccent: '#062a2c',
        contrast: '#e6ecf5',
        onContrast: '#0d1526',
      },
    },
    {
      id: 'sunrise',
      label: 'Sunrise',
      colors: {
        background: '#fffaf3',
        text: '#2b1d14',
        muted: '#6e5a4b',
        surface: '#fbeedd',
        border: '#ecd9c1',
        accent: '#c2410c',
        onAccent: '#ffffff',
        contrast: '#2b1d14',
        onContrast: '#fffaf3',
      },
      dark: {
        background: '#1a120c',
        text: '#f6e9dc',
        muted: '#bba48f',
        surface: '#271b12',
        border: '#3e2c1e',
        accent: '#fb923c',
        onAccent: '#2a1204',
        contrast: '#f6e9dc',
        onContrast: '#1a120c',
      },
    },
    {
      id: 'meadow',
      label: 'Meadow',
      colors: {
        background: '#fbfdf9',
        text: '#16251b',
        muted: '#526456',
        surface: '#e9f3ea',
        border: '#cfe0d1',
        accent: '#15803d',
        onAccent: '#ffffff',
        contrast: '#16251b',
        onContrast: '#fbfdf9',
      },
      dark: {
        background: '#0e1711',
        text: '#e3efe5',
        muted: '#9db3a2',
        surface: '#16241a',
        border: '#29402f',
        accent: '#4ade80',
        onAccent: '#052e14',
        contrast: '#e3efe5',
        onContrast: '#0e1711',
      },
    },
    {
      id: 'graphite',
      label: 'Graphite',
      colors: {
        background: '#fafafa',
        text: '#18181b',
        muted: '#5b5b66',
        surface: '#ededf0',
        border: '#d9d9de',
        accent: '#4f46e5',
        onAccent: '#ffffff',
        contrast: '#18181b',
        onContrast: '#fafafa',
      },
      dark: {
        background: '#111113',
        text: '#ececf0',
        muted: '#a1a1ab',
        surface: '#1c1c20',
        border: '#303036',
        accent: '#a5b4fc',
        onAccent: '#1e1b4b',
        contrast: '#ececf0',
        onContrast: '#111113',
      },
    },
  ],
  fonts: [
    { id: 'modern', label: 'Modern', heading: SANS, body: SANS },
    { id: 'geometric', label: 'Geometric headings', heading: GEOMETRIC, body: SANS },
    { id: 'editorial', label: 'Serif headings', heading: SERIF, body: SANS },
  ],
}
