import {
  STYLE_PREVIEW_MINUTES,
  STYLE_PREVIEW_PARAM,
  themeLayoutSchema,
  themeStyleChoiceOf,
} from '@funa-cms/shared'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { call, describeError } from '../api'
import { useAdmin } from '../context'

/** The address with the look's token on it, replacing any older one. */
const withLook = (path: string, token: string) => {
  const url = new URL(path, window.location.origin)
  url.searchParams.set(STYLE_PREVIEW_PARAM, token)
  return `${url.pathname}${url.search}`
}

/**
 * The real website in a theme and style that may not be saved yet. The server signs the look for half
 * an hour, and the website shows it to whoever holds the signed address, so the preview is exactly
 * what visitors would see. A new token is asked for shortly after each change, and again before one
 * runs out. Links followed inside the frame keep the look.
 */
export function useLookPreview(
  theme: string,
  options: Record<string, unknown>,
): {
  src: string | null
  error: string | null
  frame: RefObject<HTMLIFrameElement | null>
  onLoad: () => void
} {
  const { api } = useAdmin()
  const frame = useRef<HTMLIFrameElement>(null)
  const path = useRef('/')
  const [token, setToken] = useState<string | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [renewals, setRenewals] = useState(0)
  const choice = themeStyleChoiceOf(options)
  // The arrangement of the theme's pages travels with the look, so sections show as they're placed.
  // One that wouldn't save, such as a button's link half typed, waits until it would.
  const parsed = themeLayoutSchema.safeParse(options['layout'])
  const layout = options['layout'] !== undefined && parsed.success ? parsed.data : undefined
  const look = JSON.stringify({ theme, choice, layout })

  // biome-ignore lint/correctness/useExhaustiveDependencies: `look` stands for the theme and choice.
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const signed = await call(
          api.client.api.site['style-preview'].$post({
            json: {
              theme,
              options: {
                ...choice,
                ...(layout ? { layout } : {}),
              },
            },
          }),
        )
        if (cancelled) return
        setToken(signed.token)
        setSrc(withLook(path.current, signed.token))
        setError(null)
      } catch (failure) {
        if (!cancelled) setError(describeError(failure))
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [look, renewals, api])
  useEffect(() => {
    const timer = setInterval(
      () => setRenewals((count) => count + 1),
      (STYLE_PREVIEW_MINUTES - 5) * 60_000,
    )
    return () => clearInterval(timer)
  }, [])

  /** Keeps the look on any page reached by a link, and remembers where the preview is. */
  const onLoad = () => {
    try {
      const location = frame.current?.contentWindow?.location
      if (!location || !token || location.origin !== window.location.origin) return
      const url = new URL(location.href)
      if (url.searchParams.get(STYLE_PREVIEW_PARAM) !== token) {
        location.replace(withLook(`${url.pathname}${url.search}`, token))
        return
      }
      url.searchParams.delete(STYLE_PREVIEW_PARAM)
      path.current = `${url.pathname}${url.search}`
    } catch {
      // Another site, which can't be read or steered from here. It shows as it is.
    }
  }

  return { src, error, frame, onLoad }
}

/** How wide the page inside a thumbnail is laid out, before it's shrunk to fit. */
const THUMB_WIDTH = 1280
const THUMB_HEIGHT = 800

/**
 * A theme's home page, live and shrunk to a card: the real site in that theme, not a drawing of one.
 * It can't be clicked or focused, and screen readers skip it, as the card says what it shows.
 */
export function ThemeThumbnail({
  theme,
  options,
  className = '',
}: {
  theme: string
  options: Record<string, unknown>
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.25)
  const { src } = useLookPreview(theme, options)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setScale(element.clientWidth / THUMB_WIDTH || 0.25)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={box}
      aria-hidden="true"
      className={`relative aspect-[16/10] overflow-hidden bg-base-200 ${className}`}
    >
      {src ? (
        <iframe
          title={`${theme} thumbnail`}
          src={src}
          loading="lazy"
          tabIndex={-1}
          className="pointer-events-none absolute start-0 top-0 origin-top-left border-0 bg-white rtl:origin-top-right"
          style={{
            width: THUMB_WIDTH,
            height: THUMB_HEIGHT,
            transform: `scale(${scale})`,
          }}
        />
      ) : (
        <span className="skeleton-line absolute inset-0 rounded-none" />
      )}
    </div>
  )
}
