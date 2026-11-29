import { HookAbortError } from '@funa-cms/core-sdk'
import type { ErrorHandler, NotFoundHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ZodError } from 'zod'

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    details?: unknown
    /** Quote this when reporting a problem. It matches the server log. */
    requestId?: string
  }
}

export class ApiError extends Error {
  override name = 'ApiError'

  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

export const zodIssues = (error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
}) =>
  error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))

/**
 * Turns every failure into the same JSON shape. Unexpected errors are logged in full, and the client
 * only gets a request ID, so stack traces, SQL and file paths never leave the server.
 */
export const handleError: ErrorHandler = (error, c) => {
  const requestId = c.get('requestId' as never) as string | undefined
  const respond = (
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: unknown,
  ) => {
    const body: ApiErrorBody = {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        ...(requestId ? { requestId } : {}),
      },
    }
    return c.json(body, status)
  }

  if (error instanceof ApiError) {
    return respond(error.status, error.code, error.message, error.details)
  }
  if (error instanceof ZodError) {
    return respond(400, 'invalid_request', 'The request is not valid', zodIssues(error))
  }
  if (error instanceof HookAbortError) {
    // A plugin refusing an operation. Its message is written for the end user.
    return respond(422, 'rejected', error.message)
  }
  if (error instanceof HTTPException) {
    return respond(error.status, 'http_error', error.message || 'The request failed')
  }

  console.error(`[error] ${requestId ?? 'no-request-id'}`, error)
  return respond(500, 'internal_error', 'Something went wrong on the server')
}

export const handleNotFound: NotFoundHandler = (c) => {
  const body: ApiErrorBody = { error: { code: 'not_found', message: 'Not found' } }
  return c.json(body, 404)
}
