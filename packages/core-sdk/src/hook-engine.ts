import type { z } from 'zod'
import {
  HookAbortError,
  HookContractError,
  HookFailedError,
  HookRecursionError,
  HookTimeoutError,
} from './errors'
import type { ActionHooks, FilterHooks } from './hook-catalog'

export type FilterName = keyof FilterHooks & string
export type ActionName = keyof ActionHooks & string

export type FilterValue<K extends FilterName> = FilterHooks[K] extends { value: infer V }
  ? V
  : never
export type FilterContext<K extends FilterName> = FilterHooks[K] extends { context: infer C }
  ? C
  : never
export type ActionPayload<K extends ActionName> = ActionHooks[K]

export type DeepReadonly<T> = T extends Date | ((...args: never[]) => unknown)
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T

/** Details of the current invocation, passed as the last argument to every callback. */
export interface HookCall {
  hook: string
  plugin: string | null
  /** Aborts when the callback times out. Pass it to `fetch` so abandoned work actually stops. */
  signal: AbortSignal
}

/**
 * The value is a private copy, so a filter may change it and return it. A failed filter's changes
 * are simply discarded. The context is frozen and shared between callbacks.
 */
export type FilterCallback<K extends FilterName> = FilterCallbacks[K]

// A lookup into concrete signatures, so the compiler sees a finished return type while it checks the
// callback. With a generic signature, `{ kind: 'meta' }` returned from a filter widens to
// `{ kind: string }` and plugin authors would have to write `as const`.
type FilterCallbacks = {
  [K in FilterName]: (
    value: FilterValue<K>,
    context: DeepReadonly<FilterContext<K>>,
    call: HookCall,
  ) => FilterValue<K> | Promise<FilterValue<K>>
}

export type ActionCallback<K extends ActionName> = ActionCallbacks[K]

type ActionCallbacks = {
  [K in ActionName]: (
    payload: DeepReadonly<ActionPayload<K>>,
    call: HookCall,
  ) => void | Promise<void>
}

export interface HookOptions {
  /** Lower runs first. Callbacks with equal priority run in registration order. Default 10. */
  priority?: number
  /**
   * Set this when skipping the callback would be unsafe, as with a sanitizer or an access check.
   * Its failure then aborts the operation rather than being logged and skipped.
   */
  critical?: boolean
  /** Overrides the engine's default timeout for this callback. */
  timeoutMs?: number
}

export type FilterArgs<K extends FilterName> = [FilterContext<K>] extends [undefined]
  ? []
  : [context: FilterContext<K>]
export type ActionArgs<K extends ActionName> = [ActionPayload<K>] extends [undefined]
  ? []
  : [payload: ActionPayload<K>]

export interface HookFailure {
  kind: 'filter' | 'action'
  hook: string
  plugin: string | null
  error: unknown
}

export interface ActionResult {
  failures: HookFailure[]
}

/** Matches Node, Bun and Workers `AsyncLocalStorage`. Injected so this package stays runtime-neutral. */
export interface AsyncContextStore {
  getStore(): number | undefined
  run<R>(depth: number, callback: () => R): R
}

export type HookValidators = {
  [K in FilterName]?: (context: FilterContext<K>) => z.ZodType<FilterValue<K>>
}

export interface HookEngineOptions {
  /** Default 5 seconds. Filters usually sit on a request path, so they must be quick. */
  filterTimeoutMs?: number
  /** Default 30 seconds. Actions tend to call webhooks and other slow services. */
  actionTimeoutMs?: number
  /** Called for each isolated failure. Defaults to `console.error`. */
  onError?: (failure: HookFailure) => void
  /** Per-filter output schemas, usually from `createCoreValidators`. */
  validators?: HookValidators
  /** Enables the recursion guard. Pass `new AsyncLocalStorage<number>()` on the server. */
  asyncContext?: AsyncContextStore
  /** How deeply hooks may nest before `HookRecursionError`. Default 16. */
  maxDepth?: number
}

export interface DeferOptions {
  /** Keeps the work alive after the response. Pass `executionCtx.waitUntil` on Workers. */
  waitUntil?: (work: Promise<unknown>) => void
}

/** The registration half of the API, which is what plugins are given. */
export interface HookApi {
  addFilter<K extends FilterName>(
    hook: K,
    callback: FilterCallback<K>,
    options?: number | HookOptions,
  ): () => void
  addAction<K extends ActionName>(
    hook: K,
    callback: ActionCallback<K>,
    options?: number | HookOptions,
  ): () => void
  removeFilter<K extends FilterName>(hook: K, callback: FilterCallback<K>): boolean
  removeAction<K extends ActionName>(hook: K, callback: ActionCallback<K>): boolean
  hasFilter(hook: FilterName): boolean
  hasAction(hook: ActionName): boolean
  applyFilters<K extends FilterName>(
    hook: K,
    value: FilterValue<K>,
    ...context: FilterArgs<K>
  ): Promise<FilterValue<K>>
  doAction<K extends ActionName>(hook: K, ...payload: ActionArgs<K>): Promise<ActionResult>
  deferAction<K extends ActionName>(
    hook: K,
    payload: ActionPayload<K>,
    options?: DeferOptions,
  ): void
}

export interface ScopedHooks {
  api: HookApi
  /** Removes everything this scope registered, and refuses any later registration. */
  close(): void
}

export interface HookEngine extends HookApi {
  /** A view of the engine that tags registrations with an owner, so they can be removed together. */
  scoped(owner: string): ScopedHooks
}

const DEFAULT_PRIORITY = 10
const DEFAULT_FILTER_TIMEOUT_MS = 5000
const DEFAULT_ACTION_TIMEOUT_MS = 30_000
const DEFAULT_MAX_DEPTH = 16

type AnyCallback = (...args: never[]) => unknown

interface Registration {
  callback: AnyCallback
  priority: number
  sequence: number
  critical: boolean
  timeoutMs: number
  owner: string | null
}

type Store = Map<string, readonly Registration[]>

/** Non-cloneable values, such as objects holding functions, are passed through as they are. */
function cloneIfPossible<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value
  try {
    return structuredClone(value)
  } catch {
    return value
  }
}

/** Iterative, so a very deep value cannot overflow the stack. */
function deepFreeze<T>(root: T): T {
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (typeof current !== 'object' || current === null) continue
    // Typed arrays cannot be frozen, and frozen objects were already walked.
    if (ArrayBuffer.isView(current) || Object.isFrozen(current)) continue
    Object.freeze(current)
    for (const child of Object.values(current)) stack.push(child)
  }
  return root
}

const snapshot = <T>(value: T): T => deepFreeze(cloneIfPossible(value))

const add = (store: Store, hook: string, registration: Registration) => {
  // Copy on write: a dispatch in progress keeps iterating over the array it started with.
  const next = [...(store.get(hook) ?? []), registration].sort(
    (a, b) => a.priority - b.priority || a.sequence - b.sequence,
  )
  store.set(hook, next)
}

const removeRegistration = (store: Store, hook: string, match: (r: Registration) => boolean) => {
  const current = store.get(hook)
  const index = current?.findIndex(match) ?? -1
  if (!current || index === -1) return false
  store.set(hook, current.toSpliced(index, 1))
  return true
}

export function createHookEngine(options: HookEngineOptions = {}): HookEngine {
  const {
    filterTimeoutMs = DEFAULT_FILTER_TIMEOUT_MS,
    actionTimeoutMs = DEFAULT_ACTION_TIMEOUT_MS,
    onError = (failure) => console.error(`[hooks] ${failure.hook}`, failure.error),
    validators,
    asyncContext,
    maxDepth = DEFAULT_MAX_DEPTH,
  } = options

  const filters: Store = new Map()
  const actions: Store = new Map()
  let sequence = 0

  const report = (failure: HookFailure) => {
    // A broken logger must never turn an isolated plugin failure into an outage.
    try {
      onError(failure)
    } catch {}
  }

  const register = (
    store: Store,
    hook: string,
    callback: AnyCallback,
    options: number | HookOptions | undefined,
    owner: string | null,
    defaultTimeoutMs: number,
  ) => {
    const {
      priority = DEFAULT_PRIORITY,
      critical = false,
      timeoutMs = defaultTimeoutMs,
    } = typeof options === 'number' ? { priority: options } : (options ?? {})
    if (!Number.isFinite(priority)) throw new TypeError(`Invalid priority on "${hook}"`)
    if (!(timeoutMs > 0)) throw new TypeError(`Invalid timeout on "${hook}"`)
    sequence += 1
    const registration: Registration = {
      callback,
      priority,
      sequence,
      critical,
      timeoutMs,
      owner,
    }
    add(store, hook, registration)
    return () => {
      removeRegistration(store, hook, (r) => r === registration)
    }
  }

  const invoke = async (registration: Registration, hook: string, args: unknown[]) => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new HookTimeoutError(hook, registration.timeoutMs)
        controller.abort(error)
        reject(error)
      }, registration.timeoutMs)
    })
    const call: HookCall = { hook, plugin: registration.owner, signal: controller.signal }
    const callback = registration.callback as unknown as (...args: unknown[]) => unknown
    try {
      // The async wrapper turns a synchronous throw into a rejection. A callback that loses the race
      // stays attached to it, so a late failure cannot become an unhandled rejection.
      return await Promise.race([(async () => callback(...args, call))(), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Runs `work` one level deeper, or refuses once the nesting limit is reached. */
  const nested = <T>(hook: string, work: () => Promise<T>): Promise<T> => {
    if (!asyncContext) return work()
    const depth = asyncContext.getStore() ?? 0
    if (depth >= maxDepth) return Promise.reject(new HookRecursionError(hook, maxDepth))
    return asyncContext.run(depth + 1, work)
  }

  const checkOutput = async (hook: string, output: unknown, context: unknown) => {
    if (output === undefined) {
      throw new HookContractError(
        `A filter on "${hook}" returned nothing. It must return the value.`,
      )
    }
    const schemaFor = validators?.[hook as FilterName] as
      | ((context: unknown) => z.ZodType)
      | undefined
    if (!schemaFor) return output
    const result = await schemaFor(context).safeParseAsync(output)
    if (result.success) return result.data
    const detail = result.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ')
    throw new HookContractError(`A filter on "${hook}" returned an invalid value. ${detail}`)
  }

  const applyFilters = (hook: string, value: unknown, context: unknown): Promise<unknown> => {
    const registrations = filters.get(hook)
    if (!registrations?.length) return Promise.resolve(value)

    const frozenContext = snapshot(context)
    return nested(hook, async () => {
      let current = value
      for (const registration of registrations) {
        try {
          const output = await invoke(registration, hook, [cloneIfPossible(current), frozenContext])
          current = await checkOutput(hook, output, frozenContext)
        } catch (error) {
          if (error instanceof HookAbortError || error instanceof HookRecursionError) throw error
          if (registration.critical) throw new HookFailedError(hook, registration.owner, error)
          report({ kind: 'filter', hook, plugin: registration.owner, error })
        }
      }
      return current
    })
  }

  const doAction = (hook: string, payload: unknown): Promise<ActionResult> => {
    const registrations = actions.get(hook)
    if (!registrations?.length) return Promise.resolve({ failures: [] })

    // Taken before the first await, because a deferred caller may keep using its object.
    const frozenPayload = snapshot(payload)
    return nested(hook, async () => {
      const failures: HookFailure[] = []
      let critical: HookFailedError | undefined
      // Each action runs even if an earlier one failed: a broken webhook must not stop a cache purge.
      for (const registration of registrations) {
        try {
          await invoke(registration, hook, [frozenPayload])
        } catch (error) {
          if (error instanceof HookRecursionError) throw error
          const failure: HookFailure = { kind: 'action', hook, plugin: registration.owner, error }
          failures.push(failure)
          report(failure)
          if (registration.critical) {
            critical ??= new HookFailedError(hook, registration.owner, error)
          }
        }
      }
      if (critical) throw critical
      return { failures }
    })
  }

  const hasCallbacks = (store: Store, hook: string) => (store.get(hook)?.length ?? 0) > 0

  const createApi = (owner: string | null, isClosed: () => boolean): HookApi => {
    const guard = (hook: string) => {
      if (isClosed()) {
        throw new Error(`Plugin "${owner}" is no longer active and cannot register "${hook}"`)
      }
    }
    return {
      addFilter(hook, callback, options) {
        guard(hook)
        return register(filters, hook, callback, options, owner, filterTimeoutMs)
      },
      addAction(hook, callback, options) {
        guard(hook)
        return register(actions, hook, callback, options, owner, actionTimeoutMs)
      },
      removeFilter: (hook, callback) =>
        removeRegistration(filters, hook, (r) => r.callback === callback),
      removeAction: (hook, callback) =>
        removeRegistration(actions, hook, (r) => r.callback === callback),
      hasFilter: (hook) => hasCallbacks(filters, hook),
      hasAction: (hook) => hasCallbacks(actions, hook),
      applyFilters: <K extends FilterName>(
        hook: K,
        value: FilterValue<K>,
        ...context: FilterArgs<K>
      ) => applyFilters(hook, value, context[0]) as Promise<FilterValue<K>>,
      doAction: (hook, ...payload) => doAction(hook, payload[0]),
      deferAction(hook, payload, options) {
        const work = doAction(hook, payload).catch((error: unknown) => {
          // A critical failure was already reported when its callback failed.
          if (!(error instanceof HookFailedError)) {
            report({ kind: 'action', hook, plugin: null, error })
          }
        })
        options?.waitUntil?.(work)
      },
    }
  }

  const removeOwner = (store: Store, owner: string) => {
    for (const [hook, registrations] of store) {
      store.set(
        hook,
        registrations.filter((r) => r.owner !== owner),
      )
    }
  }

  return {
    ...createApi(null, () => false),
    scoped(owner) {
      let closed = false
      return {
        api: createApi(owner, () => closed),
        close() {
          closed = true
          removeOwner(filters, owner)
          removeOwner(actions, owner)
        },
      }
    },
  }
}
