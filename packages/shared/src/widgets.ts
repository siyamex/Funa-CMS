import { isSafeUrl } from './common'
import { type IconName, isIconName } from './interactive'

/**
 * Small ready-to-use elements for the page builder: a counter, a progress bar, a notice, a star rating
 * and an icon box. Each keeps its settings as plain values, read back through the functions below,
 * which drop anything that doesn't fit, so a page can never carry markup or styles through them.
 */

export const MAX_WIDGET_LABEL = 120
export const MAX_WIDGET_TEXT = 1000
export const MAX_AFFIX = 12
export const MAX_COUNTER = 1_000_000_000_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Text of at most `max` characters, trimmed, or `fallback` when there's none. */
function textOf(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed === '' ? fallback : trimmed.slice(0, max)
}

/** A number within limits, rounded to a step, or `fallback` when it isn't one. */
function numberOf(
  value: unknown,
  min: number,
  max: number,
  step: number,
  fallback: number,
): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number / step) * step))
}

export interface CounterSettings {
  value: number
  prefix: string
  suffix: string
  label: string
}

/** A number to count up to, such as 250 happy customers, with what goes before and after it. */
export function counterOf(attrs: unknown): CounterSettings {
  const raw = isRecord(attrs) ? attrs : {}
  return {
    value: numberOf(raw['value'], 0, MAX_COUNTER, 1, 0),
    prefix: textOf(raw['prefix'], MAX_AFFIX),
    suffix: textOf(raw['suffix'], MAX_AFFIX),
    label: textOf(raw['label'], MAX_WIDGET_LABEL),
  }
}

export interface CountdownSettings {
  /** The moment counted down to, as an ISO date with its time zone, or null when none is set. */
  until: string | null
  label: string
  /** What it says once the moment has passed. */
  done: string
}

const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** A countdown to a moment, such as a sale's end or an event's start. */
export function countdownOf(attrs: unknown): CountdownSettings {
  const raw = isRecord(attrs) ? attrs : {}
  const until = raw['until']
  return {
    until:
      typeof until === 'string' && MOMENT.test(until) && Number.isFinite(Date.parse(until))
        ? until
        : null,
    label: textOf(raw['label'], MAX_WIDGET_LABEL),
    done: textOf(raw['done'], MAX_WIDGET_LABEL),
  }
}

/** A stored moment as a date and time field takes it, in the time zone of whoever is looking. */
export function momentToField(until: string | null): string {
  if (!until) return ''
  const date = new Date(until)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}

/** What was picked in a date and time field, as it's stored, or undefined for nothing usable. */
export function momentFromField(value: string): string | undefined {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

export interface ProgressSettings {
  label: string
  percent: number
}

/** A labelled bar, filled to a whole percentage. */
export function progressOf(attrs: unknown): ProgressSettings {
  const raw = isRecord(attrs) ? attrs : {}
  return {
    label: textOf(raw['label'], MAX_WIDGET_LABEL),
    percent: numberOf(raw['percent'], 0, 100, 1, 50),
  }
}

export const noticeTones = ['info', 'success', 'warning', 'danger'] as const
export type NoticeTone = (typeof noticeTones)[number]

export interface NoticeSettings {
  tone: NoticeTone
  title: string
  text: string
}

/** A highlighted box with a short message, in one of four tones, each with its own icon. */
export function noticeOf(attrs: unknown): NoticeSettings {
  const raw = isRecord(attrs) ? attrs : {}
  const tone = raw['tone']
  return {
    tone: (noticeTones as readonly unknown[]).includes(tone) ? (tone as NoticeTone) : 'info',
    title: textOf(raw['title'], MAX_WIDGET_LABEL),
    text: textOf(raw['text'], MAX_WIDGET_TEXT),
  }
}

export const MAX_RATING = 5

export interface RatingSettings {
  /** Out of five, in halves. */
  value: number
  label: string
}

/** Stars out of five, in halves, with words to go beside them, such as who gave it. */
export function ratingOf(attrs: unknown): RatingSettings {
  const raw = isRecord(attrs) ? attrs : {}
  return {
    value: numberOf(raw['value'], 0, MAX_RATING, 0.5, 5),
    label: textOf(raw['label'], MAX_WIDGET_LABEL),
  }
}

export const iconBoxLayouts = ['stacked', 'beside'] as const
export type IconBoxLayout = (typeof iconBoxLayouts)[number]

export interface IconBoxSettings {
  icon: IconName
  title: string
  text: string
  /** Only ever http, https, mailto, tel or a path on the site. */
  href: string | null
  linkLabel: string
  layout: IconBoxLayout
}

/** An icon with a title and a few words under it, and a link if it leads somewhere. */
export function iconBoxOf(attrs: unknown): IconBoxSettings {
  const raw = isRecord(attrs) ? attrs : {}
  const href = typeof raw['href'] === 'string' ? raw['href'].trim() : ''
  const layout = raw['layout']
  return {
    icon: isIconName(raw['icon']) ? raw['icon'] : 'star',
    title: textOf(raw['title'], MAX_WIDGET_LABEL),
    text: textOf(raw['text'], MAX_WIDGET_TEXT),
    href: href !== '' && href.length <= 2048 && isSafeUrl(href) ? href : null,
    linkLabel: textOf(raw['linkLabel'], MAX_WIDGET_LABEL, 'Find out more'),
    layout: (iconBoxLayouts as readonly unknown[]).includes(layout)
      ? (layout as IconBoxLayout)
      : 'stacked',
  }
}
