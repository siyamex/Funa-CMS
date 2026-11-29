import { useSyncExternalStore } from 'react'

/**
 * The admin's light or dark look: chosen by each person in this browser, or following their device.
 * Kept in localStorage, which only ever holds this choice, and read before the admin first draws, so it
 * never flashes the wrong colours.
 */
export type ThemeChoice = 'light' | 'dark' | 'system'

const KEY = 'of-admin-theme'
const THEMES = { light: 'of-light', dark: 'of-dark' } as const
const listeners = new Set<() => void>()

function stored(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    // Storage can be blocked, as in some private windows: the device's choice then.
    return 'system'
  }
}

/** Puts a choice on the page: a theme by name, or none, so the device's preference decides. */
function apply(choice: ThemeChoice, animate: boolean): void {
  const root = document.documentElement
  if (animate) {
    root.classList.add('theme-changing')
    setTimeout(() => root.classList.remove('theme-changing'), 300)
  }
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', THEMES[choice])
}

/** Applies the stored choice. Called once, before the admin is drawn. */
export function applyStoredTheme(): void {
  apply(stored(), false)
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Not kept, but still shown for as long as the page is open.
  }
  apply(choice, true)
  current = choice
  for (const listener of listeners) listener()
}

let current: ThemeChoice | null = null

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => {
      current ??= stored()
      return current
    },
    () => 'system',
  )
}
