import type { ThemeCategory, ThemeSummary } from '@funa-cms/core-sdk'
import {
  BookOpen,
  Briefcase,
  Images,
  type LucideIcon,
  Newspaper,
  Shapes,
  ShoppingBag,
  Sparkles,
} from 'lucide-react'

/** Each kind of theme, with the icon and name the gallery shows it under. */
export const categoryInfo: Record<ThemeCategory, { label: string; icon: LucideIcon }> = {
  blog: { label: 'Blog', icon: BookOpen },
  news: { label: 'News', icon: Newspaper },
  shop: { label: 'Shop', icon: ShoppingBag },
  portfolio: { label: 'Portfolio', icon: Images },
  business: { label: 'Business', icon: Briefcase },
  agency: { label: 'Agency', icon: Sparkles },
  other: { label: 'Other', icon: Shapes },
}

/** A theme's kind, as Other for a theme from before kinds, or one the admin doesn't know. */
export const categoryOf = (theme: ThemeSummary): ThemeCategory =>
  theme.category && Object.hasOwn(categoryInfo, theme.category) ? theme.category : 'other'
