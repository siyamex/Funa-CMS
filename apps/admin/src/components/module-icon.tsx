import {
  ArrowLeftRight,
  BarChart3,
  FileText,
  FolderTree,
  Image,
  Inbox,
  LayoutDashboard,
  LayoutTemplate,
  type LucideIcon,
  MessageSquare,
  Newspaper,
  Palette,
  PanelsTopLeft,
  Puzzle,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react'

/**
 * Each area of the admin has its own icon and colour, the same wherever it appears: in the menu, on
 * the dashboard and in page headings. Icons come from Lucide, at one stroke weight; the colours are
 * gradients bright enough to tell apart, behind white strokes that stay readable on both themes.
 */
export const modules = {
  dashboard: { icon: LayoutDashboard, from: '#4f7cff', to: '#6b4dff' },
  pages: { icon: FileText, from: '#9b5cff', to: '#7a3fe0' },
  posts: { icon: Newspaper, from: '#ff9a3d', to: '#f2652c' },
  sections: { icon: LayoutTemplate, from: '#e25fd3', to: '#a948e8' },
  parts: { icon: PanelsTopLeft, from: '#7c6cff', to: '#5146e0' },
  media: { icon: Image, from: '#ff5fa2', to: '#e0397d' },
  comments: { icon: MessageSquare, from: '#ffb13d', to: '#e8862c' },
  forms: { icon: Inbox, from: '#ff6b81', to: '#e0405f' },
  taxonomies: { icon: FolderTree, from: '#8bd14a', to: '#4fa83a' },
  themes: { icon: Palette, from: '#a25cff', to: '#7646f0' },
  plugins: { icon: Puzzle, from: '#2fd0e0', to: '#1599c6' },
  users: { icon: Users, from: '#38d17e', to: '#1ea65d' },
  profile: { icon: UserRound, from: '#38d17e', to: '#1ea65d' },
  analytics: { icon: BarChart3, from: '#2fd3b6', to: '#14a593' },
  settings: { icon: Settings, from: '#8a94ad', to: '#5d6680' },
  security: { icon: ShieldCheck, from: '#2fd39a', to: '#119b6c' },
  import: { icon: ArrowLeftRight, from: '#4cb8ff', to: '#2a86e0' },
} as const satisfies Record<string, { icon: LucideIcon; from: string; to: string }>

export type ModuleName = keyof typeof modules

const SIZES = {
  xs: { box: 'size-6 rounded-md', icon: 14 },
  sm: { box: 'size-8 rounded-lg', icon: 16 },
  md: { box: 'size-10 rounded-xl', icon: 20 },
  lg: { box: 'size-12 rounded-2xl', icon: 24 },
} as const

/** A module's icon on its coloured tile. Decorative: the label beside it says what it is. */
export function ModuleIcon({
  module,
  size = 'sm',
  glow = false,
}: {
  module: ModuleName
  size?: keyof typeof SIZES
  /** A soft halo in the module's colour, for the active item or a featured card. */
  glow?: boolean
}) {
  const { icon: Icon, from, to } = modules[module]
  const { box, icon } = SIZES[size]
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center text-white ${box}`}
      style={{
        backgroundImage: `linear-gradient(135deg, ${from}, ${to})`,
        boxShadow: glow
          ? `0 6px 16px -6px ${to}, inset 0 1px 0 rgb(255 255 255 / 25%)`
          : 'inset 0 1px 0 rgb(255 255 255 / 25%)',
      }}
    >
      <Icon size={icon} strokeWidth={2} />
    </span>
  )
}
