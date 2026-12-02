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

describe('the site’s layout choices', () => {
  test('leave the theme’s own look in place until made', () => {
    expect(themeStyleCss(theme, {})).not.toContain('scale')
    expect(themeStyleCss(theme, {})).not.toContain('--of-radius')
    expect(themeStyleCss({}, {})).toBe('')
  })

  test('become the shared tokens every theme reads', () => {
    const css = themeStyleCss(theme, {
      textSize: 'large',
      width: 'wide',
      spacing: 'compact',
      corners: 'square',
      buttons: 'pill',
    })
    for (const token of [
      '--of-font-scale:1.0625',
      '--of-width-scale:1.2',
      '--of-space-scale:0.75',
      '--of-radius:0',
      '--of-radius-large:0',
      '--of-button-radius:999px',
    ]) {
      expect(css).toContain(token)
    }
  })

  test('apply to a theme without palettes too', () => {
    expect(themeStyleCss({}, { corners: 'round', colorMode: 'dark' })).toBe(
      ':root:root{--of-radius:1rem;--of-radius-small:0.5rem;--of-radius-large:1.5rem;color-scheme:dark}',
    )
  })

  test('always light never switches, and always dark uses the palette’s dark colours', () => {
    const light = themeStyleCss(theme, { colorMode: 'light' })
    expect(light).not.toContain('prefers-color-scheme')
    expect(light).toContain('color-scheme:light')
    expect(light).toContain('--of-color-background:#ffffff')

    const dark = themeStyleCss(theme, { colorMode: 'dark' })
    expect(dark).not.toContain('prefers-color-scheme')
    expect(dark).toContain('--of-color-background:#000000')
    expect(dark).toContain('--of-color-accent:#8ab4ff')

    // A palette without a dark version stays as it is.
    expect(themeStyleCss(theme, { palette: 'second', colorMode: 'dark' })).toContain(
      '--of-color-accent:#aa3300',
    )
  })

  test('ignore values that aren’t on the list', () => {
    const css = themeStyleCss(theme, {
      corners: 'x;}</style>' as never,
      width: 'enormous' as never,
    })
    expect(css).not.toContain('<')
    expect(css).not.toContain('radius')
    expect(css).not.toContain('width')
  })
})

describe('defineTheme and styles', () => {
  const base = { slug: 'styled', name: 'Styled', version: '1.0.0', templates: { index: 'I' } }

  test('says what kind of site a theme suits, as Other when it doesn’t say', () => {
    expect(themeSummary(defineTheme({ ...base, category: 'shop' })).category).toBe('shop')
    expect(themeSummary(defineTheme(base)).category).toBe('other')
    expect(() => defineTheme({ ...base, category: 'casino' as never })).toThrow(
      ThemeDefinitionError,
    )
  })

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

describe('the site’s own fonts', () => {
  const families = [
    {
      id: 'brand',
      name: 'Brand Sans',
      faces: [
        {
          url: '/media/2026/11/brand.woff2',
          weight: 400,
          style: 'normal' as const,
          format: 'woff2',
        },
        {
          url: '/media/2026/11/brand-bold.woff2',
          weight: 700,
          style: 'normal' as const,
          format: 'woff2',
        },
      ],
    },
    {
      id: 'naskh',
      name: 'Naskh',
      faces: [
        { url: '/media/naskh.ttf', weight: 400, style: 'normal' as const, format: 'truetype' },
      ],
    },
  ]

  test('are written only when chosen, ahead of the theme’s own fonts', () => {
    expect(themeStyleCss(theme, {}, families)).not.toContain('@font-face')
    const css = themeStyleCss(theme, { headingFont: 'brand', font: 'serif' }, families)
    expect(css.match(/@font-face/g)).toHaveLength(2)
    expect(css).toContain('src:url("/media/2026/11/brand.woff2") format("woff2");font-weight:400')
    expect(css).toContain('font-display:swap')
    expect(css).toContain('--theme-font-heading:"funa-brand", "Iowan Old Style", Georgia, serif')
    // Text keeps the theme's pairing.
    expect(css).not.toContain('--theme-font-body:"funa')
  })

  test('one family for both is written once, and works for a theme without palettes', () => {
    const css = themeStyleCss({}, { headingFont: 'naskh', bodyFont: 'naskh' }, families)
    expect(css.match(/@font-face/g)).toHaveLength(1)
    expect(css).toContain('--of-font-body:"funa-naskh", system-ui, sans-serif')
  })

  test('a family that’s gone, or a file that can’t be written safely, is left out', () => {
    expect(themeStyleCss(theme, { headingFont: 'gone' }, families)).not.toContain('funa-')
    const sneaky = [
      {
        id: 'bad',
        name: 'Bad',
        faces: [
          {
            url: '/x.woff2");}body{color:red',
            weight: 400,
            style: 'normal' as const,
            format: 'woff2',
          },
          { url: 'javascript:alert(1)', weight: 400, style: 'normal' as const, format: 'woff2' },
          { url: '/ok.woff2', weight: 400, style: 'normal' as const, format: 'svg' },
        ],
      },
    ]
    const css = themeStyleCss(theme, { headingFont: 'bad' }, sneaky)
    expect(css).not.toContain('@font-face')
    expect(css).not.toContain('funa-bad')
  })
})
