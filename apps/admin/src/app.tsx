import { type AdminPluginDefinition, createSlotRegistry } from '@funa-cms/core-sdk/admin'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type RouterHistory, RouterProvider } from '@tanstack/react-router'
import { useState } from 'react'
import { type AdminApi, ApiRequestError } from './api'
import { AdminContext, type AdminServices } from './context'
import { createAdminRouter } from './router'

export interface AdminAppProps {
  api: AdminApi
  plugins?: readonly AdminPluginDefinition[]
  /** For tests. The browser's address bar otherwise. */
  history?: RouterHistory
}

const isClientError = (error: unknown) =>
  error instanceof ApiRequestError && error.status >= 400 && error.status < 500

function createAdmin({ api, plugins = [], history }: AdminAppProps) {
  // A 401 anywhere means the session has ended, such as expiring or being revoked by an admin.
  // Forgetting the user sends every screen back to sign-in.
  const sessionEnded = (error: unknown) => {
    if (error instanceof ApiRequestError && error.status === 401) {
      queryClient.setQueryData(['me'], null)
      void router.invalidate()
    }
  }
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: sessionEnded }),
    mutationCache: new MutationCache({ onError: sessionEnded }),
    defaultOptions: {
      queries: {
        // A refusal won't change on a second try. A dropped connection might.
        retry: (count, error) => !isClientError(error) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  })
  const router = createAdminRouter({ queryClient, api }, history)
  const services: AdminServices = { api, slots: createSlotRegistry(), plugins }
  return { queryClient, router, services }
}

export function AdminApp(props: AdminAppProps) {
  // Created once. Changing props after mount isn't supported, and the admin never does.
  const [{ queryClient, router, services }] = useState(() => createAdmin(props))
  return (
    <AdminContext.Provider value={services}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AdminContext.Provider>
  )
}
