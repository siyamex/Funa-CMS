import {
  type CommentStatus,
  commentStatusSchema,
  FORM_ID,
  idSchema,
  isSocialProvider,
  type MediaKind,
  mediaKindSchema,
  type PostStatus,
  postStatusSchema,
  type SocialProvider,
} from '@funa-cms/shared'
import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router'
import type { AdminApi } from './api'
import { ForgotPasswordPage, ResetPasswordPage, SignUpPage } from './pages/account'
import { CommentsPage } from './pages/comments'
import { Dashboard } from './pages/dashboard'
import { FormsPage } from './pages/forms'
import { ImportPage } from './pages/import'
import { Layout } from './pages/layout'
import { MediaLibraryPage } from './pages/media-library'
import { PluginsPage } from './pages/plugins'
import { PostListPage } from './pages/post-list'
import { ProfilePage } from './pages/profile'
import { SettingsPage } from './pages/settings'
import { SetupPage } from './pages/setup'
import { SignInPage } from './pages/sign-in'
import { NotFound, Root, RouteError } from './pages/status'
import { TaxonomiesPage } from './pages/taxonomies'
import { TermsPage } from './pages/terms'
import { UsersPage } from './pages/users'
import { meQuery, setupQuery } from './queries'
import { safeRedirect } from './redirect'
import { EDITOR_PANELS, type EditorPanel, ThemeEditorPage } from './theme/theme-editor'
import { ThemeGalleryPage } from './theme/theme-gallery'

export interface RouterContext {
  queryClient: QueryClient
  api: AdminApi
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: RouteError,
})

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  // `redirect` is a page of the admin. `return` is a page of the public site, such as the post a
  // reader wants to comment on, which is outside the admin's router. `notice` says what just
  // happened: an address confirmed, or a password chosen. `error` comes from a confirmation link
  // that has expired.
  validateSearch: (search: Record<string, unknown>): SignInSearch => ({
    ...(typeof search['redirect'] === 'string' ? { redirect: search['redirect'] } : {}),
    ...(typeof search['return'] === 'string' ? { return: search['return'] } : {}),
    ...(search['notice'] === 'confirmed' || search['notice'] === 'password'
      ? { notice: search['notice'] }
      : {}),
    ...(typeof search['error'] === 'string' ? { error: search['error'].slice(0, 100) } : {}),
    ...(isSocialProvider(search['via']) || search['via'] === 'service'
      ? { via: search['via'] }
      : {}),
  }),
  beforeLoad: async ({ context, search }) => {
    const { queryClient, api } = context
    if ((await queryClient.ensureQueryData(setupQuery(api))).needsSetup) {
      throw redirect({ to: '/setup' })
    }
    if (await queryClient.ensureQueryData(meQuery(api))) {
      if (search.return !== undefined) {
        window.location.replace(safeRedirect(search.return))
        return
      }
      throw redirect({ to: safeRedirect(search.redirect) })
    }
  },
  component: SignInPage,
})

export interface SignInSearch {
  redirect?: string
  return?: string
  notice?: 'confirmed' | 'password'
  error?: string
  /**
   * The service someone came back from, when `error` is its code rather than a link's: `service` when
   * the server couldn't tell which.
   */
  via?: SocialProvider | 'service'
}

/** Coming back to the profile from connecting a service: which one, and its error code if it failed. */
export interface ProfileSearch {
  linked?: SocialProvider
  via?: SocialProvider
  error?: string
}

/** A page for people who aren't signed in, which needs the site set up first. */
const needsSetupFirst = async ({ context }: { context: RouterContext }) => {
  if ((await context.queryClient.ensureQueryData(setupQuery(context.api))).needsSetup) {
    throw redirect({ to: '/setup' })
  }
}

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  beforeLoad: needsSetupFirst,
  component: ForgotPasswordPage,
})

// Opened from an emailed link, signed in or not: the link is what proves who it's for.
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  validateSearch: (search: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof search['token'] === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(search['token'])
      ? { token: search['token'] }
      : {}),
    ...(typeof search['error'] === 'string' ? { error: search['error'].slice(0, 100) } : {}),
  }),
  beforeLoad: needsSetupFirst,
  component: ResetPasswordPage,
})

const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-up',
  validateSearch: (search: Record<string, unknown>): { return?: string } =>
    typeof search['return'] === 'string' ? { return: search['return'] } : {},
  beforeLoad: async ({ context }) => {
    await needsSetupFirst({ context })
    // Someone already signed in has an account.
    if (await context.queryClient.ensureQueryData(meQuery(context.api))) throw redirect({ to: '/' })
  },
  component: SignUpPage,
})

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    if (!(await context.queryClient.ensureQueryData(setupQuery(context.api))).needsSetup) {
      throw redirect({ to: '/' })
    }
  },
  component: SetupPage,
})

/** Everything that needs a signed-in user. */
const authedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'authed',
  beforeLoad: async ({ context, location }) => {
    const { queryClient, api } = context
    if ((await queryClient.ensureQueryData(setupQuery(api))).needsSetup) {
      throw redirect({ to: '/setup' })
    }
    const me = await queryClient.ensureQueryData(meQuery(api))
    if (!me) {
      const back = location.pathname === '/' ? {} : { redirect: location.href }
      throw redirect({ to: '/sign-in', search: back })
    }
  },
  component: Layout,
})

const dashboardRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/',
  component: Dashboard,
})

interface PostListSearch {
  status?: PostStatus
  search?: string
  mine?: boolean
}

const postListRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/content/$type',
  validateSearch: (search: Record<string, unknown>): PostListSearch => {
    const status = postStatusSchema.safeParse(search['status'])
    const text = typeof search['search'] === 'string' ? search['search'].trim().slice(0, 100) : ''
    return {
      ...(status.success ? { status: status.data } : {}),
      ...(text ? { search: text } : {}),
      ...(search['mine'] === true || search['mine'] === 'true' ? { mine: true } : {}),
    }
  },
  component: PostListPage,
})

/**
 * The editor. The post is a search parameter rather than part of the path, so the first save of a new
 * post can add its id without the router remounting the editor mid-sentence.
 */
const postEditorRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/content/$type/edit',
  validateSearch: (search: Record<string, unknown>): { id?: string } =>
    typeof search['id'] === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(search['id'])
      ? { id: search['id'] }
      : {},
  // TipTap is most of the admin's code, so it loads only when someone opens the editor.
  component: lazyRouteComponent(() => import('./pages/post-editor'), 'PostEditorPage'),
})

interface MediaSearch {
  kind?: MediaKind
  search?: string
  mine?: boolean
}

const mediaRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/media',
  validateSearch: (search: Record<string, unknown>): MediaSearch => {
    const kind = mediaKindSchema.safeParse(search['kind'])
    const text = typeof search['search'] === 'string' ? search['search'].trim().slice(0, 100) : ''
    return {
      ...(kind.success ? { kind: kind.data } : {}),
      ...(text ? { search: text } : {}),
      ...(search['mine'] === true || search['mine'] === 'true' ? { mine: true } : {}),
    }
  },
  component: MediaLibraryPage,
})

const commentsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/comments',
  validateSearch: (search: Record<string, unknown>): { status?: CommentStatus; post?: string } => {
    const status = commentStatusSchema.safeParse(search['status'])
    const post = idSchema.safeParse(search['post'])
    return {
      ...(status.success ? { status: status.data } : {}),
      ...(post.success ? { post: post.data } : {}),
    }
  },
  component: CommentsPage,
})

const formsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/forms',
  validateSearch: (
    search: Record<string, unknown>,
  ): { form?: string; spam?: boolean; submission?: string } => {
    const form =
      typeof search['form'] === 'string' && FORM_ID.test(search['form'])
        ? search['form']
        : undefined
    const submission = idSchema.safeParse(search['submission'])
    return {
      ...(form ? { form } : {}),
      ...(search['spam'] === true || search['spam'] === 'true' ? { spam: true } : {}),
      ...(submission.success ? { submission: submission.data } : {}),
    }
  },
  component: FormsPage,
})

const taxonomiesRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/taxonomies',
  component: TaxonomiesPage,
})

const termsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/taxonomies/$slug',
  component: TermsPage,
})

const usersRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/users',
  component: UsersPage,
})

const settingsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search['tab'] === 'string' && search['tab'].length <= 100 ? { tab: search['tab'] } : {},
  // Appearance moved out of Settings to a page of its own; old links and bookmarks still land there.
  beforeLoad: ({ search }) => {
    if (search.tab === 'appearance') throw redirect({ to: '/theme', search: {} })
  },
  component: SettingsPage,
})

const themeRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/theme',
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search['tab'] === 'string' && search['tab'].length <= 20 ? { tab: search['tab'] } : {},
  // The header and footer, and the site's CSS, moved into the theme editor; old links land there.
  beforeLoad: ({ search }) => {
    if (search.tab === 'parts' || search.tab === 'css') {
      throw redirect({ to: '/theme/edit', search: { panel: search.tab } })
    }
    if (search.tab === 'design') throw redirect({ to: '/theme/edit', search: { panel: 'styles' } })
  },
  component: ThemeGalleryPage,
})

const themeEditorRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/theme/edit',
  validateSearch: (search: Record<string, unknown>): { theme?: string; panel?: EditorPanel } => ({
    ...(typeof search['theme'] === 'string' && /^[a-z0-9-]{1,64}$/.test(search['theme'])
      ? { theme: search['theme'] }
      : {}),
    ...(EDITOR_PANELS.some((each) => each.id === search['panel'])
      ? { panel: search['panel'] as EditorPanel }
      : {}),
  }),
  component: ThemeEditorPage,
})

const pluginsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/plugins',
  component: PluginsPage,
})

const importRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/import',
  component: ImportPage,
})

const profileRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/profile',
  validateSearch: (search: Record<string, unknown>): ProfileSearch => ({
    ...(isSocialProvider(search['linked']) ? { linked: search['linked'] } : {}),
    ...(isSocialProvider(search['via']) ? { via: search['via'] } : {}),
    ...(typeof search['error'] === 'string' ? { error: search['error'].slice(0, 100) } : {}),
  }),
  component: ProfilePage,
})

export const routeTree = rootRoute.addChildren([
  signInRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  signUpRoute,
  setupRoute,
  authedRoute.addChildren([
    dashboardRoute,
    postListRoute,
    postEditorRoute,
    mediaRoute,
    commentsRoute,
    formsRoute,
    taxonomiesRoute,
    termsRoute,
    usersRoute,
    settingsRoute,
    themeRoute,
    themeEditorRoute,
    pluginsRoute,
    importRoute,
    profileRoute,
  ]),
])

export function createAdminRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context,
    basepath: '/admin',
    defaultPreload: 'intent',
    scrollRestoration: true,
    ...(history ? { history } : {}),
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAdminRouter>
  }
}
