import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useAdmin } from '../context'
import { publicSettingsQuery } from '../queries'

/**
 * The frame around the screens shown before anyone is signed in: signing in, setting up the site,
 * and choosing a password. The site's name sits above a single glass card on the admin's backdrop.
 */
export function AuthFrame({
  title,
  description,
  children,
  wide = false,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
  wide?: boolean
}) {
  const { api } = useAdmin()
  // Already fetched for the page's language, so this costs no request.
  const { data } = useQuery(publicSettingsQuery(api))
  const siteTitle = data?.site.title
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex flex-col items-center gap-2 text-center">
        {/* The admin is always served under /admin/, beside the API. */}
        <img
          src="/admin/apple-touch-icon.png"
          alt=""
          width={56}
          height={56}
          className="size-14 drop-shadow-[0_8px_16px_rgb(16_18_40/18%)]"
        />
        {siteTitle ? <p className="text-sm font-medium opacity-70">{siteTitle}</p> : null}
      </div>
      <div className={`card glass-panel w-full ${wide ? 'max-w-md' : 'max-w-sm'}`}>
        <div className="card-body gap-5 p-6 sm:p-8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {description ? <p className="mt-1 text-sm opacity-70">{description}</p> : null}
          </div>
          {children}
        </div>
      </div>
    </main>
  )
}
