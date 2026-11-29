/**
 * The choices layout blocks offer: sections, columns, buttons, spacers, galleries and videos. Each is a
 * short list of names rather than free CSS, so a page can't carry styles of its own, and a theme decides
 * what each name looks like. The renderer drops any value that isn't one of these.
 */

export const sectionWidths = ['contained', 'wide', 'full'] as const
export type SectionWidth = (typeof sectionWidths)[number]

export const spacings = ['none', 'small', 'medium', 'large', 'xlarge'] as const
export type Spacing = (typeof spacings)[number]

export const sectionHeights = ['auto', 'half', 'screen'] as const
export type SectionHeight = (typeof sectionHeights)[number]

export const alignments = ['start', 'center', 'end'] as const
export type Alignment = (typeof alignments)[number]

/** Colours from the theme's palette, so a page follows the theme when it changes. */
export const colorTokens = ['background', 'surface', 'accent', 'contrast'] as const
export type ColorToken = (typeof colorTokens)[number]

/** A colour of one's own, written as `#rrggbb`. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export const columnGaps = ['small', 'medium', 'large'] as const
export type ColumnGap = (typeof columnGaps)[number]

/** Where side-by-side columns go one above another: on phones, or on tablets and phones. */
export const stackPoints = ['phone', 'tablet', 'never'] as const
export type StackPoint = (typeof stackPoints)[number]

export const buttonStyles = ['primary', 'secondary', 'outline', 'link'] as const
export type ButtonStyle = (typeof buttonStyles)[number]

export const buttonSizes = ['small', 'medium', 'large'] as const
export type ButtonSize = (typeof buttonSizes)[number]

export const spacerSizes = ['small', 'medium', 'large', 'xlarge'] as const
export type SpacerSize = (typeof spacerSizes)[number]

export const MIN_COLUMN_WIDTH = 10
export const MAX_COLUMN_WIDTH = 90
export const MAX_COLUMNS = 6
export const MIN_GALLERY_COLUMNS = 1
export const MAX_GALLERY_COLUMNS = 6
/** How much a background image is darkened, in percent, so text over it stays readable. */
export const MAX_OVERLAY = 90

/** An anchor, so a menu can link to `#pricing` on a page. */
export const ANCHOR = /^[a-z][a-z0-9-]{0,63}$/

/** A `#rrggbb` colour's relative luminance, as WCAG defines it. */
function luminanceOf(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/**
 * Whether light or dark text reads better on a colour, by the contrast WCAG measures. Used for a
 * colour of one's own, where the theme can't have chosen a text colour for it.
 */
export function readsBestOn(hex: string): 'light' | 'dark' {
  const luminance = luminanceOf(hex)
  // White text on it, against black text on it: whichever contrasts more.
  const withWhite = 1.05 / (luminance + 0.05)
  const withBlack = (luminance + 0.05) / 0.05
  return withWhite >= withBlack ? 'light' : 'dark'
}

/**
 * The contrast between two `#rrggbb` colours, from 1 to 21, as WCAG measures it. Body text needs at
 * least 4.5, and large text 3, to be readable by people with low vision.
 */
export function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [luminanceOf(first), luminanceOf(second)].sort((a, b) => b - a) as [
    number,
    number,
  ]
  return (lighter + 0.05) / (darker + 0.05)
}
