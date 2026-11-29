import { useFills } from '@funa-cms/core-sdk/react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useAdmin } from '../context'
import { hasCapability, meQuery } from '../queries'
import { MenuSettings } from '../settings/menus'
import {
  AppearanceSettings,
  CacheSettings,
  CommentSettings,
  GeneralSettings,
  MediaSettings,
} from '../settings/sections'

const route = getRouteApi('/authed/settings')

const coreTabs: { id: string; label: string; render: () => ReactNode }[] = [
  { id: 'general', label: 'General', render: () => <GeneralSettings /> },
  { id: 'appearance', label: 'Appearance', render: () => <AppearanceSettings /> },
  { id: 'menus', label: 'Menus', render: () => <MenuSettings /> },
  { id: 'comments', label: 'Comments', render: () => <CommentSettings /> },
  { id: 'media', label: 'Media', render: () => <MediaSettings /> },
  { id: 'cache', label: 'Cache', render: () => <CacheSettings /> },
]

export function SettingsPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const { tab = 'general' } = route.useSearch()
  // Plugins add their own tabs. Each renders inside an error boundary.
  const pluginTabs = useFills('settings:tabs')

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!hasCapability(me, 'settings.manage')) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p>Your role doesn’t include changing the site’s settings.</p>
      </div>
    )
  }

  const tabs = [
    ...coreTabs.map(({ id, label }) => ({ id, label })),
    ...pluginTabs.map((fill) => ({ id: `plugin:${fill.key}`, label: fill.meta.label })),
  ]
  const active = tabs.some((item) => item.id === tab) ? tab : 'general'
  const content =
    coreTabs.find((item) => item.id === active)?.render() ??
    pluginTabs.find((fill) => `plugin:${fill.key}` === active)?.element

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <div role="tablist" aria-label="Settings" className="tabs tabs-box tabs-sm self-start">
        {tabs.map((item) => (
          <Link
            key={item.id}
            role="tab"
            to="/settings"
            search={{ tab: item.id }}
            aria-selected={active === item.id}
            className={`tab ${active === item.id ? 'tab-active' : ''}`}
          >
            {item.label}
          </Link>
        ))}
      </div>
      <section aria-label={tabs.find((item) => item.id === active)?.label}>{content}</section>
    </div>
  )
}
