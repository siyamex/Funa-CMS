import { type ClientRequestOptions, hc } from 'hono/client'
import type { AppType } from './app'

export type { InferRequestType, InferResponseType } from 'hono/client'
export type { ApiErrorBody } from './errors'
export type { ImportNote, ImportReport, ImportTally } from './import/wxr'
export type { ImportCounts, ImportEvent } from './routes/import'
export type { AppType }

/** The typed API client for the admin and themes. Imports only types from the server. */
export const createApiClient = (baseUrl: string, options?: ClientRequestOptions) =>
  hc<AppType>(baseUrl, options)
