import { useQuery } from '@tanstack/react-query'
import { type ErrorComponentProps, Link, Outlet } from '@tanstack/react-router'
import { Compass, TriangleAlert } from 'lucide-react'
import { useEffect } from 'react'
import { describeError } from '../api'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'

/**
 * Follows the site's language and direction, so an Arabic or Persian site gets a right-to-left admin.
 * Until the settings arrive, or if they can't be read, the page stays left-to-right English.
 */
export function Root() {
  const { api } = useAdmin()
  const { data } = useQuery(publicSettingsQuery(api))
  const site = data?.site

  useEffect(() => {
    const root = document.documentElement
    root.lang = site?.locale ?? 'en'
    root.dir = site?.direction ?? 'ltr'
    document.title = site?.title ? `${site.title} admin` : 'Admin'
  }, [site?.locale, site?.direction, site?.title])

  return <Outlet />
}

export function NotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      <span
        aria-hidden="true"
        className="grid size-16 place-items-center rounded-3xl bg-primary/10 text-primary"
      >
        <Compass size={30} strokeWidth={1.5} />
      </span>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Page not found</h1>
      <p className="opacity-70">This page doesn’t exist in the admin.</p>
      <Link to="/" className="btn btn-primary mt-2">
        Back to the dashboard
      </Link>
    </div>
  )
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      <span
        aria-hidden="true"
        className="grid size-16 place-items-center rounded-3xl bg-error/10 text-error"
      >
        <TriangleAlert size={30} strokeWidth={1.5} />
      </span>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Something went wrong</h1>
      <p role="alert" className="opacity-70">
        {describeError(error)}
      </p>
      <button type="button" className="btn btn-primary mt-2" onClick={reset}>
        Try again
      </button>
    </div>
  )
}
