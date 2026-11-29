import type { ThemeMenuItem } from '@funa-cms/core-sdk'
import type { RenderSite } from '@funa-cms/core-sdk/render'
import type { NavItem } from '@funa-cms/shared'

/**
 * The site's details as a header or footer shows them in the builder: its title and tagline, and its
 * menus. A menu link to one of the site's pages doesn't go anywhere here, since clicking in the builder
 * picks things rather than following links.
 */
export function builderSite(settings: {
  site: { title: string; tagline: string; locale?: string; timezone?: string }
  nav: Record<string, NavItem[]>
}): RenderSite {
  const items = (list: readonly NavItem[]): ThemeMenuItem[] =>
    list.map((item) => ({
      label: item.label,
      href: item.target.kind === 'url' ? item.target.url : '#',
      openInNewTab: item.openInNewTab,
      children: items(item.children),
    }))
  return {
    title: settings.site.title,
    tagline: settings.site.tagline,
    menus: Object.fromEntries(
      Object.entries(settings.nav).map(([name, list]) => [name, items(list)]),
    ),
    year: new Date().getFullYear(),
    locale: settings.site.locale,
    timeZone: settings.site.timezone,
  }
}
