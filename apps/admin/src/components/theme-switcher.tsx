import { Monitor, Moon, Sun } from 'lucide-react'
import { setThemeChoice, type ThemeChoice, useThemeChoice } from '../theme'

const CHOICES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/**
 * Light, dark or the device's choice, as three buttons in a row, the chosen one marked. `compact`
 * shows the icons alone, for the top bar; their names stay for screen readers and as tooltips.
 */
export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const choice = useThemeChoice()
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons; a fieldset would need a visible legend here.
    <div
      role="group"
      aria-label="Colour theme"
      className="inline-flex items-center gap-0.5 rounded-full border border-[var(--of-hairline)] bg-base-200/60 p-0.5"
    >
      {CHOICES.map(({ value, label, icon: Icon }) => {
        const chosen = choice === value
        return (
          <button
            key={value}
            type="button"
            aria-pressed={chosen}
            title={label}
            aria-label={compact ? `${label} theme` : undefined}
            onClick={() => setThemeChoice(value)}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
              chosen
                ? 'bg-base-100 text-base-content shadow-sm'
                : 'text-base-content/60 hover:text-base-content'
            }`}
          >
            <Icon size={14} aria-hidden="true" />
            {compact ? null : label}
          </button>
        )
      })}
    </div>
  )
}
