import type { ThemeSummary } from '@funa-cms/core-sdk'
import type { InferResponseType } from '@funa-cms/server/rpc'
import { type Capability, type Role, THEMES_PATH } from '@funa-cms/shared'
import { queryOptions } from '@tanstack/react-query'
import { type AdminApi, ApiRequestError, call } from './api'

type Client = AdminApi['client']

export type Me = NonNullable<InferResponseType<Client['api']['me']['$get'], 200>>
export type PublicSettings = InferResponseType<Client['api']['settings']['public']['$get'], 200>
export type PostTypeInfo = InferResponseType<
  Client['api']['post-types']['$get'],
  200
>['items'][number]
export type Post = InferResponseType<Client['api']['posts'][':id']['$get'], 200>
export type PostListItem = InferResponseType<Client['api']['posts']['$get'], 200>['items'][number]
export type Taxonomy = InferResponseType<Client['api']['taxonomies']['$get'], 200>['items'][number]
export type PostTerm = InferResponseType<
  Client['api']['posts'][':id']['terms']['$get'],
  200
>['items'][number]

export type QueuedComment = InferResponseType<
  Client['api']['comments']['$get'],
  200
>['items'][number]
export type CommentCounts = InferResponseType<Client['api']['comments']['counts']['$get'], 200>
export type Term = InferResponseType<Client['api']['terms'][':id']['$get'], 200>

/** Comments in each state, site-wide or for one post. Refreshed every half minute for the badge. */
export const commentCountsQuery = (api: AdminApi, postId?: string) =>
  queryOptions({
    queryKey: ['comment-counts', postId ?? null],
    queryFn: () =>
      call(api.client.api.comments.counts.$get({ query: postId ? { post: postId } : {} })),
    staleTime: 30_000,
    refetchInterval: 60_000,
  })

/** Enough for any real category list, and a bound on how long a broken one can keep us paging. */
const MAX_TERMS_LOADED = 2000
const TERMS_PAGE_SIZE = 100

/** Every term of a taxonomy, paging through the API's 100 at a time. */
export async function loadAllTerms(api: AdminApi, taxonomy: string): Promise<Term[]> {
  const terms: Term[] = []
  let after: string | undefined
  do {
    const page = await call(
      api.client.api.taxonomies[':slug'].terms.$get({
        param: { slug: taxonomy },
        query: { limit: String(TERMS_PAGE_SIZE), ...(after ? { after } : {}) },
      }),
    )
    terms.push(...page.items)
    after = page.nextAfter ?? undefined
  } while (after && terms.length < MAX_TERMS_LOADED)
  return terms
}

export const termsQuery = (api: AdminApi, taxonomy: string) =>
  queryOptions({
    queryKey: ['terms', taxonomy],
    queryFn: () => loadAllTerms(api, taxonomy),
    staleTime: 60_000,
  })

export const postTypesQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['post-types'],
    queryFn: async () => (await call(api.client.api['post-types'].$get())).items,
    staleTime: 5 * 60_000,
  })

export const postQuery = (api: AdminApi, id: string) =>
  queryOptions({
    queryKey: ['post', id],
    queryFn: () => call(api.client.api.posts[':id'].$get({ param: { id } })),
    // The editor keeps its own copy once open. A refetch must never replace what someone is typing.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  })

export const taxonomiesQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['taxonomies'],
    queryFn: async () => (await call(api.client.api.taxonomies.$get())).items,
    staleTime: 60_000,
  })

/** The signed-in user, or null for nobody. Any other failure is a real error. */
export const meQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['me'],
    queryFn: async (): Promise<Me | null> => {
      try {
        return await call(api.client.api.me.$get())
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 401) return null
        throw error
      }
    },
    staleTime: 60_000,
  })

export const setupQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['setup'],
    queryFn: () => call(api.client.api.setup.$get()),
    // Once a site is set up it stays that way.
    staleTime: Number.POSITIVE_INFINITY,
  })

export const publicSettingsQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['settings', 'public'],
    queryFn: () => call(api.client.api.settings.public.$get()),
    staleTime: 5 * 60_000,
  })

export const hasCapability = (me: Pick<Me, 'capabilities'>, capability: Capability) =>
  (me.capabilities as readonly string[]).includes(capability)

/** Subscribers hold no capabilities, so there's nothing in the admin for them. */
export const canUseAdmin = (me: Pick<Me, 'capabilities'>) => me.capabilities.length > 0

export const roleLabels: Record<Role, string> = {
  super_admin: 'Super admin',
  editor: 'Editor',
  author: 'Author',
  contributor: 'Contributor',
  subscriber: 'Subscriber',
}

/**
 * The themes installed in the website, which knows them; the API doesn't. Null when the website can't
 * be reached, such as while only the API and admin are running.
 */
export const themesQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['site-themes'],
    queryFn: async (): Promise<ThemeSummary[] | null> => {
      try {
        const response = await api.request(THEMES_PATH, { headers: { accept: 'application/json' } })
        if (!response.ok) return null
        const body = (await response.json()) as { themes?: unknown }
        return Array.isArray(body.themes) ? (body.themes as ThemeSummary[]) : null
      } catch {
        return null
      }
    },
    staleTime: 60_000,
  })
