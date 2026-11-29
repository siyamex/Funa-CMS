import { SlotProvider } from '@funa-cms/core-sdk/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { call, describeError, signOut } from '../api'
import { ErrorAlert } from '../components/form'
import { CommandPalette } from '../components/shell/command-palette'
import { navGroups } from '../components/shell/nav'
import { Sidebar } from '../components/shell/sidebar'
import { TopBar, type Waiting } from '../components/shell/topbar'
import { loadActivePlugins, useAdmin } from '../context'
import {
  canUseAdmin,
  commentCountsQuery,
  hasCapability,
  type Me,
  meQuery,
  postTypesQuery,
  publicSettingsQuery,
  roleLabels,
} from '../queries'

const DRAWER_ID = 'admin-navigation'
const COLLAPSED_KEY = 'of-admin-menu-collapsed'
const DESKTOP = '(min-width: 1024px)'

/** Whether the screen is wide enough for the menu to sit beside the page rather than slide in. */
function useDesktop(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== 'function') return () => {}
      const query = window.matchMedia(DESKTOP)
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP).matches,
    () => true,
  )
}

/** The menu narrowed to its icons, remembered in this browser. Storage can be refused; then it isn't. */
function useCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggle = useCallback(() => {
    setCollapsed((value) => {
      const next = !value
      try {
        if (next) localStorage.setItem(COLLAPSED_KEY, '1')
        else localStorage.removeItem(COLLAPSED_KEY)
      } catch {
        // Not remembered, but still narrowed for now.
      }
      return next
    })
  }, [])
  return [collapsed, toggle]
}

function useSignOut() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const run = async () => {
    setPending(true)
    setError(null)
    try {
      await signOut(api)
      // Nothing cached for this user may be shown to whoever signs in next.
      queryClient.clear()
      await navigate({ to: '/sign-in' })
    } catch (failure) {
      setError(describeError(failure))
      setPending(false)
    }
  }
  return { run, error, pending }
}

function NoAccess({ me }: { me: Me }) {
  const signOut = useSignOut()
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card glass-panel w-full max-w-md">
        <div className="card-body gap-4">
          <h1 className="card-title text-2xl">No access to the admin</h1>
          <p>
            You’re signed in as {me.name || me.email}. {roleLabels[me.role]} accounts can’t use the
            admin. Ask a site administrator if you need more access.
          </p>
          {signOut.error ? <ErrorAlert>{signOut.error}</ErrorAlert> : null}
          <button
            type="button"
            className="btn btn-primary self-start"
            disabled={signOut.pending}
            onClick={signOut.run}
          >
            Sign out
          </button>
        </div>
      </div>
    </main>
  )
}

/**
 * Every signed-in page: the menu down the side (a drawer on a phone), the bar along the top, and
 * search over both, opened from the bar or with Ctrl+K.
 */
export function Layout() {
  const services = useAdmin()
  const { data: me } = useQuery(meQuery(services.api))
  const { data: settings } = useQuery(publicSettingsQuery(services.api))
  const usable = me !== null && me !== undefined && canUseAdmin(me)
  const { data: postTypes = [] } = useQuery({
    ...postTypesQuery(services.api),
    enabled: usable,
  })
  const { data: counts } = useQuery({
    ...commentCountsQuery(services.api),
    enabled: usable && hasCapability(me, 'comment.moderate'),
  })
  // The same list, under the same key, as the forms page, so marking one read updates both.
  const { data: inbox } = useQuery({
    queryKey: ['forms'],
    queryFn: () => call(services.api.client.api.forms.$get()),
    enabled: usable && hasCapability(me, 'form.manage'),
  })
  const signOut = useSignOut()
  const desktop = useDesktop()
  const [collapsed, toggleCollapsed] = useCollapsed()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  // Leaving a page closes the phone menu, however the page was left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each change of address.
  useEffect(() => setDrawerOpen(false), [pathname])

  // Ctrl+K, or ⌘K on a Mac, searches from anywhere in the admin.
  useEffect(() => {
    if (!usable) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearching(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [usable])

  const waiting: Waiting = useMemo(
    () => ({
      comments: counts?.pending ?? 0,
      forms: (inbox?.items ?? [])
        .filter((form) => form.unread > 0)
        .map((form) => ({ key: form.formId, name: form.name, unread: form.unread })),
    }),
    [counts, inbox],
  )
  const groups = useMemo(
    () =>
      me && usable
        ? navGroups(me, postTypes, {
            comments: waiting.comments,
            messages: waiting.forms.reduce((sum, form) => sum + form.unread, 0),
          })
        : [],
    [me, usable, postTypes, waiting],
  )

  const actor = useMemo(() => (me ? { id: me.id, role: me.role } : null), [me])
  const failures = me ? loadActivePlugins(services, me.plugins) : []

  // The session ended while the admin was open, such as signing out in another tab.
  if (me === null) return <Navigate to="/sign-in" />
  if (!me) return null
  if (!canUseAdmin(me)) return <NoAccess me={me} />

  const siteTitle = settings?.site.title ?? 'Admin'

  return (
    <SlotProvider registry={services.slots} actor={actor}>
      <div className="drawer lg:drawer-open">
        <input
          id={DRAWER_ID}
          type="checkbox"
          className="drawer-toggle"
          checked={drawerOpen}
          onChange={(event) => setDrawerOpen(event.target.checked)}
        />
        <div className="drawer-content flex min-h-dvh min-w-0 flex-col">
          <TopBar
            me={me}
            siteUrl={settings?.site.url ?? null}
            waiting={waiting}
            drawerId={DRAWER_ID}
            onSearch={() => setSearching(true)}
            onSignOut={signOut.run}
            signingOut={signOut.pending}
          />
          <main className="flex min-w-0 flex-1 flex-col gap-4 p-3 pt-5 sm:p-4 sm:pt-6 lg:ps-0 lg:pe-6 lg:pb-8">
            {signOut.error ? <ErrorAlert>{signOut.error}</ErrorAlert> : null}
            {failures.length > 0 && hasCapability(me, 'plugin.manage') ? (
              <div role="status" className="alert alert-warning alert-soft">
                <span>
                  {failures.length === 1 ? 'A plugin’s' : 'Some plugins’'} admin panels couldn’t
                  load:{' '}
                  {failures.map((failure) => `${failure.slug} (${failure.message})`).join(', ')}
                </span>
              </div>
            ) : null}
            <Outlet />
          </main>
        </div>
        <div className="drawer-side z-40 lg:z-20">
          <label htmlFor={DRAWER_ID} className="drawer-overlay" aria-label="Close the menu" />
          <div className="h-dvh p-3">
            <Sidebar
              groups={groups}
              siteTitle={siteTitle}
              collapsed={desktop && collapsed}
              onToggleCollapsed={desktop ? toggleCollapsed : undefined}
              onNavigate={() => setDrawerOpen(false)}
            />
          </div>
        </div>
      </div>
      <CommandPalette
        open={searching}
        onClose={() => setSearching(false)}
        groups={groups}
        me={me}
      />
    </SlotProvider>
  )
}
