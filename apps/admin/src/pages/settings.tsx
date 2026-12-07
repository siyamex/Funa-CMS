import { useFills } from '@funa-cms/core-sdk/react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import {
  Gauge,
  Image,
  type LucideIcon,
  MessageSquare,
  PanelTop,
  PencilRuler,
  Puzzle,
  SlidersHorizontal,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Loading, NoAccess, PageHeader } from '../components/page'
import { useAdmin } from '../context'
import { hasCapability, meQuery } from '../queries'
import { MenuSettings } from '../settings/menus'
import {
  CacheSettings,
  CommentSettings,
  EditorSettings,
  GeneralSettings,
  MediaSettings,
} from '../settings/sections'

const route = getRouteApi('/authed/settings')

const coreTabs: { id: string; label: string; icon: LucideIcon; render: () => ReactNode }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, render: () => <GeneralSettings /> },
  { id: 'menus', label: 'Menus', icon: PanelTop, render: () => <MenuSettings /> },
  { id: 'comments', label: 'Comments', icon: MessageSquare, render: () => <CommentSettings /> },
  { id: 'editor', label: 'Editor', icon: PencilRuler, render: () => <EditorSettings /> },
  { id: 'media', label: 'Media', icon: Image, render: () => <MediaSettings /> },
  { id: 'cache', label: 'Cache', icon: Gauge, render: () => <CacheSettings /> },
]

export function SettingsPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const { tab = 'general' } = route.useSearch()
  // Plugins add their own tabs. Each renders inside an error boundary.
  const pluginTabs = useFills('settings:tabs')

  if (!me) return <Loading />
  if (!hasCapability(me, 'settings.manage')) {
    return (
      <NoAccess module="settings" title="Settings">
        Your role doesn’t include changing the site’s settings.
      </NoAccess>
    )
  }

  const tabs: { id: string; label: string; icon: LucideIcon }[] = [
    ...coreTabs.map(({ id, label, icon }) => ({ id, label, icon })),
    ...pluginTabs.map((fill) => ({
      id: `plugin:${fill.key}`,
      label: fill.meta.label,
      icon: Puzzle,
    })),
  ]
  const active = tabs.some((item) => item.id === tab) ? tab : 'general'
  const content =
    coreTabs.find((item) => item.id === active)?.render() ??
    pluginTabs.find((fill) => `plugin:${fill.key}` === active)?.element

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        module="settings"
        title="Settings"
        description="How the site reads, looks and behaves, from its name to its menus."
      />
      <div className="flex flex-col gap-6">
        <div
          role="tablist"
          aria-label="Settings"
          className="card max-w-full flex-row gap-1 self-start overflow-x-auto bg-base-100 p-1.5"
        >
          {tabs.map((item) => {
            const Icon = item.icon
            const selected = active === item.id
            return (
              <Link
                key={item.id}
                role="tab"
                to="/settings"
                search={{ tab: item.id }}
                aria-selected={selected}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors ${
                  selected ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-base-content/5'
                }`}
              >
                <Icon size={16} aria-hidden="true" className={selected ? '' : 'opacity-60'} />
                {item.label}
              </Link>
            )
          })}
        </div>
        <section
          aria-label={tabs.find((item) => item.id === active)?.label}
          className="flex min-w-0 flex-col gap-6"
        >
          {content}
        </section>
      </div>
    </div>
  )
}
