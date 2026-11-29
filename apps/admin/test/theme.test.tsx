import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeSwitcher } from '../src/components/theme-switcher'
import { applyStoredTheme, setThemeChoice } from '../src/theme'

/** The admin's light, dark or system look: chosen, kept in this browser, and put on the page. */

const root = () => document.documentElement

afterEach(() => {
  cleanup()
  act(() => setThemeChoice('system'))
})

describe('the colour theme', () => {
  test('light and dark are named on the page and kept; system leaves it to the device', () => {
    act(() => setThemeChoice('dark'))
    expect(root().getAttribute('data-theme')).toBe('of-dark')
    expect(localStorage.getItem('of-admin-theme')).toBe('dark')
    act(() => setThemeChoice('light'))
    expect(root().getAttribute('data-theme')).toBe('of-light')
    act(() => setThemeChoice('system'))
    expect(root().hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem('of-admin-theme')).toBeNull()
  })

  test('a kept choice is applied before the admin draws, and anything else counts as system', () => {
    localStorage.setItem('of-admin-theme', 'dark')
    root().removeAttribute('data-theme')
    applyStoredTheme()
    expect(root().getAttribute('data-theme')).toBe('of-dark')
    localStorage.setItem('of-admin-theme', 'purple')
    applyStoredTheme()
    expect(root().hasAttribute('data-theme')).toBe(false)
  })

  test('the switcher shows the choice and changes it', async () => {
    render(<ThemeSwitcher />)
    const group = screen.getByRole('group', { name: 'Colour theme' })
    expect(group).toBeTruthy()
    expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe(
      'false',
    )
    expect(root().getAttribute('data-theme')).toBe('of-dark')
  })

  test('compact, its buttons are still named for screen readers', () => {
    render(<ThemeSwitcher compact />)
    expect(screen.getByRole('button', { name: 'Light theme' }).textContent).toBe('')
  })
})
