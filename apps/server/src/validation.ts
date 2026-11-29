import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { ZodType } from 'zod'
import { ApiError, zodIssues } from './errors'

/** `zValidator` with failures in the API's standard error shape. */
export const validate = <Target extends keyof ValidationTargets, Schema extends ZodType>(
  target: Target,
  schema: Schema,
) =>
  zValidator(target, schema, (result) => {
    if (!result.success) {
      throw new ApiError(
        400,
        'invalid_request',
        'The request is not valid',
        zodIssues(result.error),
      )
    }
  })
