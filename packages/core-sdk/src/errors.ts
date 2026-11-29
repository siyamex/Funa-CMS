/**
 * Thrown by a plugin on purpose to reject an operation, for example a filter on `post:beforeSave`
 * refusing a reserved slug. It always reaches the caller, and its message is meant for the end user.
 * Any other error thrown by a plugin is treated as a bug and isolated unless it is marked `critical`.
 */
export class HookAbortError extends Error {
  override name = 'HookAbortError'
}

/** A `critical` callback failed, so the operation it guards cannot safely continue. */
export class HookFailedError extends Error {
  override name = 'HookFailedError'

  constructor(
    readonly hook: string,
    readonly plugin: string | null,
    cause: unknown,
  ) {
    super(`Critical callback on "${hook}" failed (plugin: ${plugin ?? 'core'})`, { cause })
  }
}

/** A callback did not settle in time. Reported as a normal failure, so it is isolated by default. */
export class HookTimeoutError extends Error {
  override name = 'HookTimeoutError'

  constructor(
    readonly hook: string,
    readonly timeoutMs: number,
  ) {
    super(`Callback on "${hook}" did not finish within ${timeoutMs}ms`)
  }
}

/** A filter returned nothing, or a value that fails the hook's schema. */
export class HookContractError extends Error {
  override name = 'HookContractError'
}

/**
 * Hooks fired from inside hooks went too deep, the classic `post:onPublish` callback that saves the
 * post and publishes it again. Always reaches the top so the loop stops at once.
 */
export class HookRecursionError extends Error {
  override name = 'HookRecursionError'

  constructor(
    readonly hook: string,
    readonly limit: number,
  ) {
    super(
      `Hook "${hook}" exceeded the nesting limit of ${limit}. A callback is re-triggering itself.`,
    )
  }
}

/** A plugin tried to register something that is already taken or reserved. */
export class RegistrationError extends Error {
  override name = 'RegistrationError'
}

/** A theme's definition is wrong, or a site asked for a theme that isn't installed. */
export class ThemeDefinitionError extends Error {
  override name = 'ThemeDefinitionError'
}
