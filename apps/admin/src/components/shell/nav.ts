import { SAVED_SECTION_TYPE, SITE_PART_TYPE } from '@funa-cms/shared'
import { canBrowseMedia } from '../../media/media'
import { hasCapability, type Me, type PostTypeInfo } from '../../queries'
import type { ModuleName } from '../module-icon'

/**
 * What the admin's menu holds, for this person: each place they may use, grouped, with its icon and
 * any count waiting there. Built from their capabilities, so it only tidies the menu; the API still
 * refuses what someone can't do.
 */
export interface NavLinkTarget {
  to: string
  params?: Record<string, string>
  search?: Record<string, string>
}

export interface NavEntry {
  key: string
  label: string
  module: ModuleName
  link: NavLinkTarget
  /** How many things are waiting there, shown beside it. */
  badge?: { count: number; label: string }
  /** Places within it, shown while it's the current one. */
  children?: { key: string; label: string; link: NavLinkTarget }[]
}

export interface NavGroup {
  label: string | null
  entries: NavEntry[]
}

const moduleOfType = (slug: string): ModuleName =>
  slug === 'page' ? 'pages' : slug === SAVED_SECTION_TYPE ? 'sections' : 'posts'

export const SETTINGS_TABS = [
  { id: 'general', label: 'General' },
  { id: 'menus', label: 'Menus' },
  { id: 'comments', label: 'Comments' },
  { id: 'media', label: 'Media' },
  { id: 'cache', label: 'Cache' },
] as const

export function navGroups(
  me: Me,
  postTypes: readonly PostTypeInfo[],
  waiting: { comments: number; messages: number },
): NavGroup[] {
  const can = (capability: Parameters<typeof hasCapability>[1]) => hasCapability(me, capability)
  const content: NavEntry[] = []
  if (can('post.create')) {
    for (const type of postTypes) {
      // The header, footer and templates are built from Theme, Header & footer.
      if (type.slug === SITE_PART_TYPE) continue
      content.push({
        key: `type:${type.slug}`,
        label: type.labels.plural,
        module: moduleOfType(type.slug),
        link: { to: '/content/$type', params: { type: type.slug }, search: {} },
      })
    }
  }
  if (canBrowseMedia(me)) {
    content.push({
      key: 'media',
      label: 'Media',
      module: 'media',
      link: { to: '/media', search: {} },
    })
  }
  if (can('comment.moderate')) {
    content.push({
      key: 'comments',
      label: 'Comments',
      module: 'comments',
      link: { to: '/comments', search: {} },
      ...(waiting.comments > 0
        ? { badge: { count: waiting.comments, label: `${waiting.comments} waiting` } }
        : {}),
    })
  }
  if (can('form.manage')) {
    content.push({
      key: 'forms',
      label: 'Forms',
      module: 'forms',
      link: { to: '/forms', search: {} },
      ...(waiting.messages > 0
        ? { badge: { count: waiting.messages, label: `${waiting.messages} new` } }
        : {}),
    })
  }
  if (can('taxonomy.manage')) {
    content.push({
      key: 'taxonomies',
      label: 'Categories & tags',
      module: 'taxonomies',
      link: { to: '/taxonomies' },
    })
  }

  const manage: NavEntry[] = []
  if (can('settings.manage')) {
    manage.push({
      key: 'theme',
      label: 'Theme',
      module: 'themes',
      link: { to: '/theme', search: {} },
      children: [
        { key: 'theme:all', label: 'All themes', link: { to: '/theme', search: {} } },
        { key: 'theme:edit', label: 'Customize', link: { to: '/theme/edit', search: {} } },
        {
          key: 'theme:parts',
          label: 'Header & footer',
          link: { to: '/theme/edit', search: { panel: 'parts' } },
        },
      ],
    })
  }
  if (can('user.read')) {
    manage.push({ key: 'users', label: 'Users', module: 'users', link: { to: '/users' } })
  }
  if (can('plugin.manage')) {
    manage.push({ key: 'plugins', label: 'Plugins', module: 'plugins', link: { to: '/plugins' } })
  }
  if (can('import.run') || can('site.export')) {
    manage.push({
      key: 'import',
      label: 'Import and export',
      module: 'import',
      link: { to: '/import' },
    })
  }
  if (can('settings.manage')) {
    manage.push({
      key: 'settings',
      label: 'Settings',
      module: 'settings',
      link: { to: '/settings', search: {} },
      children: SETTINGS_TABS.map((tab) => ({
        key: `settings:${tab.id}`,
        label: tab.label,
        link: { to: '/settings', search: { tab: tab.id } },
      })),
    })
  }

  const groups: NavGroup[] = [
    {
      label: null,
      entries: [{ key: 'dashboard', label: 'Dashboard', module: 'dashboard', link: { to: '/' } }],
    },
    { label: 'Content', entries: content },
    { label: 'Manage', entries: manage },
  ]
  return groups.filter((group) => group.entries.length > 0)
}

/** Whether an address is this entry's: its own page, or anywhere within it. */
export function isCurrent(entry: NavEntry, pathname: string): boolean {
  const path = pathname.replace(/^\/admin/, '') || '/'
  if (entry.link.to === '/') return path === '/'
  if (entry.link.to === '/content/$type') {
    const type = entry.link.params?.['type'] ?? ''
    return path === `/content/${type}` || path.startsWith(`/content/${type}/`)
  }
  return path === entry.link.to || path.startsWith(`${entry.link.to}/`)
}
