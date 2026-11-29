import type { ThemeSummary } from '@funa-cms/core-sdk/theme'
import { HEX_COLOR, readsBestOn, themeStyleChoiceOf } from '@funa-cms/shared'
import type { CSSProperties } from 'react'

/**
 * The active theme's chosen palette and fonts as the variables the layout blocks read, so the canvas
 * shows sections in the site's own colours. The same variables the website writes on `:root`, set here
 * on the canvas alone. Light colours: the builder isn't the place to judge dark mode.
 */
export function canvasLook(theme: ThemeSummary | undefined, options: unknown): CSSProperties {
  const style = theme?.style
  if (!style) return {}
  const choice = themeStyleChoiceOf(options)
  const palette = style.palettes.find((each) => each.id === choice.palette) ?? style.palettes[0]
  const font = style.fonts.find((each) => each.id === choice.font) ?? style.fonts[0]
  if (!palette) return {}
  const colors = palette.colors
  const accent = choice.accent && HEX_COLOR.test(choice.accent) ? choice.accent : colors.accent
  const onAccent = choice.accent
    ? readsBestOn(accent) === 'light'
      ? '#ffffff'
      : '#111111'
    : colors.onAccent
  return {
    '--of-color-background': colors.background,
    '--of-color-on-background': colors.text,
    '--of-color-surface': colors.surface,
    '--of-color-on-surface': colors.text,
    '--of-color-accent': accent,
    '--of-color-on-accent': onAccent,
    '--of-color-contrast': colors.contrast,
    '--of-color-on-contrast': colors.onContrast,
    '--theme-text': colors.text,
    '--theme-muted': colors.muted,
    '--theme-border': colors.border,
    background: colors.background,
    color: colors.text,
    ...(font
      ? {
          fontFamily: font.body,
          '--builder-heading-font': font.heading,
          '--of-font-heading': font.heading,
          '--of-font-body': font.body,
        }
      : {}),
  } as CSSProperties
}

/** The palette's colours by name, as `#rrggbb`, for checking that text and background contrast. */
export function paletteOf(look: CSSProperties): Record<string, string> {
  const palette: Record<string, string> = {}
  const variables = look as Record<string, unknown>
  for (const name of [
    'background',
    'surface',
    'accent',
    'contrast',
    'on-background',
    'on-surface',
    'on-accent',
    'on-contrast',
  ]) {
    const value = variables[`--of-color-${name}`]
    if (typeof value === 'string' && HEX_COLOR.test(value)) palette[name] = value
  }
  return palette
}
