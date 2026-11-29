import { describe, expect, test } from 'bun:test'
import {
  defineTheme,
  resolveThemeStyle,
  type ThemeColors,
  ThemeDefinitionError,
  type ThemeStyle,
  themeStyleCss,
  themeSummary,
} from '../src'

const colors = (accent: string, background = '#ffffff'): ThemeColors => ({
  background,
  text: '#111111',
  muted: '#666666',
  surface: '#eeeeee',
  border: '#dddddd',
  accent,
  onAccent: '#ffffff',
  contrast: '#111111',
  onContrast: '#ffffff',
})

const style: ThemeStyle = {
  palettes: [
    { id: 'first', label: 'First', colors: colors('#1f5fbf'), dark: colors('#8ab4ff', '#000000') },
    { id: 'second', label: 'Second', colors: colors('#aa3300') },
  ],
  fonts: [
    { id: 'sans', label: 'Sans', heading: 'system-ui, sans-serif', body: 'system-ui, sans-serif' },
    {
      id: 'serif',
      label: 'Serif',
      heading: '"Iowan Old Style", Georgia, serif',
      body: 'Georgia, serif',
    },
  ],
}

const theme = { style }

describe('the site’s chosen palette and fonts', () => {
  test('start from the theme’s first palette and pairing', () => {
    const css = themeStyleCss(theme, {})
    expect(css).toStartWith(':root{--of-color-background:#ffffff;')
    expect(css).toContain('--of-color-accent:#1f5fbf')
    expect(css).toContain('--theme-font-heading:system-ui, sans-serif')
    // The palette has a dark version, which applies where the reader's device prefers dark.
    expect(css).toContain(
      '@media (prefers-color-scheme: dark){:root{--of-color-background:#000000;',
    )
    expect(css).toContain('--of-color-accent:#8ab4ff')
  })

  test('follow the choice, and fall back where a choice is no longer offered', () => {
    const chosen = themeStyleCss(theme, { palette: 'second', font: 'serif' })
    expect(chosen).toContain('--of-color-accent:#aa3300')
    expect(chosen).toContain('--theme-font-body:Georgia, serif')
    expect(chosen).not.toContain('prefers-color-scheme')
    expect(resolveThemeStyle(theme, { palette: 'gone', font: 'gone' })).toMatchObject({
      palette: { id: 'first' },
      font: { id: 'sans' },
      accent: null,
    })
  })

  test('an accent of one’s own replaces the palette’s, in light and dark, with readable text on it', () => {
    const css = themeStyleCss(theme, { accent: '#FFEE00' })
    expect(css.match(/--of-color-accent:#ffee00/g)).toHaveLength(2)
    expect(css).toContain('--of-color-on-accent:#111111')
    expect(themeStyleCss(theme, { accent: '#102030' })).toContain('--of-color-on-accent:#ffffff')
    // Anything that isn't six hex digits is ignored.
    expect(themeStyleCss(theme, { accent: 'red;}</style><script>' })).toContain(
      '--of-color-accent:#1f5fbf',
    )
  })

  test('nothing in a theme can end the style early, even one that skipped defineTheme', () => {
    const sneaky = {
      style: {
        palettes: [
          { id: 'x', label: 'X', colors: colors('#123456;}</style><script>alert(1)</script>') },
        ],
        fonts: [{ id: 'x', label: 'X', heading: 'a</style><script>', body: 'serif' }],
      },
    }
    const css = themeStyleCss(sneaky, {})
    expect(css).not.toContain('<')
    expect(css).not.toContain('--of-color-accent')
    expect(css).not.toContain('--theme-font-heading')
    expect(themeStyleCss({}, { palette: 'first' })).toBe('')
  })
})

describe('defineTheme and styles', () => {
  const base = { slug: 'styled', name: 'Styled', version: '1.0.0', templates: { index: 'I' } }

  test('accepts palettes and pairings, and tells the admin about them', () => {
    const defined = defineTheme({ ...base, style })
    expect(themeSummary(defined).style).toEqual({
      palettes: [
        {
          id: 'first',
          label: 'First',
          colors: colors('#1f5fbf'),
          dark: colors('#8ab4ff', '#000000'),
        },
        { id: 'second', label: 'Second', colors: colors('#aa3300'), dark: null },
      ],
      fonts: style.fonts,
    })
    expect(themeSummary(defineTheme(base)).style).toBeNull()
  })

  test('refuses colours that aren’t #rrggbb, font stacks that could break out, and repeated ids', () => {
    const refused = (changed: Partial<ThemeStyle>) => {
      try {
        defineTheme({ ...base, style: { ...style, ...changed } })
        return null
      } catch (error) {
        expect(error).toBeInstanceOf(ThemeDefinitionError)
        return (error as Error).message
      }
    }
    expect(refused({ palettes: [{ id: 'a', label: 'A', colors: colors('blue') }] })).toContain(
      'Use a colour written as #rrggbb',
    )
    expect(
      refused({ fonts: [{ id: 'a', label: 'A', heading: 'x;}</style>', body: 'serif' }] }),
    ).toContain('Use font names, quotes, spaces and commas only')
    expect(refused({ palettes: [] })).not.toBeNull()
    expect(
      refused({
        palettes: [
          { id: 'a', label: 'A', colors: colors('#000000') },
          { id: 'a', label: 'Again', colors: colors('#000000') },
        ],
      }),
    ).toContain('Palette ids must differ')
  })
})
