import type { ThemeListItem, ThemePage } from '@funa-cms/core-sdk'
import { type PostHeading, readingMinutesOf, renderAst } from '@funa-cms/core-sdk/render'
import { MAX_POST_LIST, postListSources } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { call } from '../api'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'
import type { TemplateSample } from './context'

/** How many of the latest posts a list template shows while it's built. */
const SAMPLE_SIZE = 12

/**
 * A real post and list of the site's own, for a template's elements to show while it's built: its
 * latest published post, with its details as the site gives them, and its latest posts. A site with
 * nothing published yet gets nothing, and the elements say so.
 */
export function useTemplateSample(template: 'single' | 'archive' | null): TemplateSample {
  const { api } = useAdmin()
  const settings = useQuery(publicSettingsQuery(api))
  const latest = useQuery({
    queryKey: ['template-sample', 'latest'],
    enabled: template !== null,
    queryFn: async () =>
      call(
        api.client.api.posts.$get({
          query: {
            type: 'post',
            status: 'published',
            order: 'published',
            limit: String(SAMPLE_SIZE + 1),
          },
        }),
      ),
  })
  const newest = latest.data?.items[0]
  const shown = useQuery({
    queryKey: ['template-sample', 'post', newest?.id ?? ''],
    enabled: template === 'single' && newest?.path !== undefined && newest.path !== null,
    queryFn: async () => {
      const [post, page] = await Promise.all([
        call(api.client.api.posts[':id'].$get({ param: { id: newest?.id ?? '' } })),
        call(api.client.api.site.page.$get({ query: { path: newest?.path ?? '/' } })),
      ])
      return { post, page: page as unknown as ThemePage }
    },
  })

  if (template === null || !latest.data) return {}
  const siteUrl = (settings.data?.site.url ?? '').replace(/\/+$/, '')
  const items: ThemeListItem[] = latest.data.items.map((item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    excerpt: item.excerpt,
    path: item.path,
    publishedAt: item.publishedAt,
    author: item.authorName
      ? { id: item.authorId, name: item.authorName, path: `/author/${item.authorId}` }
      : null,
    // The list doesn't carry pictures or categories, and a template is laid out the same without.
    featuredImage: null,
    category: null,
    readingMinutes: 1,
  }))

  const others = items.filter((item) => item.id !== newest?.id)
  const lists: Record<string, ThemeListItem[]> = {}
  for (const source of postListSources) {
    if (source === 'listing') continue
    for (let count = 1; count <= MAX_POST_LIST; count += 1) {
      lists[`${source}:${count}`] = others.slice(0, count)
    }
  }

  if (template === 'archive') {
    return {
      lists,
      listing: {
        items: items.slice(0, SAMPLE_SIZE),
        page: 1,
        totalPages: latest.data.items.length > SAMPLE_SIZE ? 2 : 1,
        totalItems: items.length,
        basePath: '/',
        title: 'Latest posts',
        kicker: null,
        description: null,
        query: null,
      },
    }
  }

  const route = shown.data?.page.route
  if (!shown.data || route?.kind !== 'post') return { lists }
  const { post } = shown.data
  const headings: PostHeading[] = []
  const contentHtml = renderAst(post.contentAst, {
    headingIds: true,
    onHeading: (heading) => headings.push(heading),
  })
  const themePost = route.post
  return {
    lists,
    post: {
      title: themePost.title,
      path: themePost.path,
      url: themePost.path && siteUrl ? `${siteUrl}${themePost.path}` : null,
      publishedAt: themePost.publishedAt,
      updatedAt: themePost.updatedAt,
      author: themePost.author
        ? { name: themePost.author.name, path: themePost.author.path }
        : null,
      featuredImage: themePost.featuredImage,
      excerpt: themePost.excerpt,
      contentHtml,
      terms: themePost.terms,
      headings,
      readingMinutes: readingMinutesOf(contentHtml),
    },
  }
}
