import type { ThemeStyle } from '@funa-cms/core-sdk'

const NEWS_SERIF =
  '"Times New Roman", Times, "Noto Serif", Georgia, "Noto Naskh Arabic", "Noto Serif Hebrew", serif'
const READING = 'Georgia, "Iowan Old Style", "Noto Serif", "Noto Naskh Arabic", serif'
const GROTESQUE =
  '"Franklin Gothic Medium", "Arial Narrow", Arial, "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif'
const SYSTEM =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", sans-serif'

/** Gazette's palettes: newsprint and ink, with one colour for what's important. */
export const style: ThemeStyle = {
  palettes: [
    {
      id: 'newsprint',
      label: 'Newsprint',
      colors: {
        background: '#ffffff',
        text: '#121212',
        muted: '#5f5f5f',
        surface: '#f3f1ec',
        border: '#dcdcdc',
        accent: '#b3121d',
        onAccent: '#ffffff',
        contrast: '#121212',
        onContrast: '#ffffff',
      },
      dark: {
        background: '#121212',
        text: '#ececec',
        muted: '#a2a2a2',
        surface: '#1c1c1c',
        border: '#333333',
        accent: '#ff6b6b',
        onAccent: '#2b0003',
        contrast: '#ececec',
        onContrast: '#121212',
      },
    },
    {
      id: 'sepia',
      label: 'Sepia',
      colors: {
        background: '#fbf6ec',
        text: '#2a2118',
        muted: '#6d5f4f',
        surface: '#f1e8d7',
        border: '#ddd0b8',
        accent: '#8a4b0f',
        onAccent: '#ffffff',
        contrast: '#2a2118',
        onContrast: '#fbf6ec',
      },
      dark: {
        background: '#17130e',
        text: '#efe5d4',
        muted: '#b0a28c',
        surface: '#221c14',
        border: '#3a3023',
        accent: '#e0a458',
        onAccent: '#2a1700',
        contrast: '#efe5d4',
        onContrast: '#17130e',
      },
    },
    {
      id: 'navy',
      label: 'Navy',
      colors: {
        background: '#fcfcfd',
        text: '#0f1b2d',
        muted: '#51607a',
        surface: '#eef1f6',
        border: '#d5dbe6',
        accent: '#1d4ed8',
        onAccent: '#ffffff',
        contrast: '#0f1b2d',
        onContrast: '#fcfcfd',
      },
      dark: {
        background: '#0b1220',
        text: '#e5eaf3',
        muted: '#97a3ba',
        surface: '#131c2e',
        border: '#28344b',
        accent: '#93c5fd',
        onAccent: '#0a1a33',
        contrast: '#e5eaf3',
        onContrast: '#0b1220',
      },
    },
  ],
  fonts: [
    { id: 'classic', label: 'Classic newspaper', heading: NEWS_SERIF, body: READING },
    { id: 'modern', label: 'Bold sans headlines', heading: GROTESQUE, body: READING },
    { id: 'sans', label: 'Sans throughout', heading: GROTESQUE, body: SYSTEM },
  ],
}
