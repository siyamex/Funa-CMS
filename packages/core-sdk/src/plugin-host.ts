import {
  identifierSchema,
  isSocialProvider,
  type SettingsValue,
  type SocialProvider,
  socialProviders,
} from '@funa-cms/shared'
import { z } from 'zod'
import type { ContentApi, ContentRegistry } from './content-registry'
import type { HookApi, HookEngine } from './hook-engine'

/** Bumped on breaking changes to the plugin API. Plugins declare the version they were built for. */
export const SDK_API_VERSION = 1

export interface PluginLogger {
  info(message: string, ...details: unknown[]): void
  warn(message: string, ...details: unknown[]): void
  error(message: string, ...details: unknown[]): void
}

/** What a plugin may change about signing in. */
export interface AuthApi {
  /**
   * Offers signing in with a service, beside an email and password. It shows only once the server has
   * that service's client ID and secret in its environment; until then the plugin can say what's
   * missing. Asking twice is the same as asking once.
   */
  enableSocialSignIn(provider: SocialProvider): void
}

export interface PluginContext<TOptions> {
  slug: string
  /** The plugin's options from site settings, already validated. */
  options: TOptions
  hooks: HookApi
  content: ContentApi
  auth: AuthApi
  log: PluginLogger
}

export interface PluginDefinition<TSchema extends z.ZodType = z.ZodType> {
  slug: string
  name: string
  version: string
  /** The `SDK_API_VERSION` this plugin was built against. */
  apiVersion: number
  /** Other plugins that must be active and set up first. */
  dependencies?: readonly string[]
  /** Validates this plugin's stored options. It should supply defaults for every field. */
  options?: TSchema
  setup(context: PluginContext<z.output<TSchema>>): void | Promise<void>
  /** Releases anything `setup` opened. Hooks and content registrations are removed automatically. */
  teardown?(): void | Promise<void>
}

/** Preserves the option types so `setup` receives them without annotations. */
export function definePlugin<TSchema extends z.ZodType = z.ZodType<Record<string, never>>>(
  plugin: PluginDefinition<TSchema>,
): PluginDefinition<TSchema> {
  return plugin
}

export type PluginState = 'active' | 'failed' | 'blocked' | 'missing'

export interface PluginStatus {
  slug: string
  /** Null when the plugin is listed in settings but is not installed. */
  version: string | null
  state: PluginState
  /** Suitable for showing in the admin. */
  message: string | null
}

export type ActivePluginRef = SettingsValue<'plugins.active'>[number]

export interface PluginHostOptions {
  hooks: HookEngine
  content: ContentRegistry
  /** How long one plugin's setup may take. Default 10 seconds. */
  setupTimeoutMs?: number
  createLogger?: (slug: string) => PluginLogger
}

export interface LoadOptions {
  /** Every installed plugin. Bundled statically, because Workers cannot load code at runtime. */
  installed: readonly PluginDefinition<never>[] | readonly PluginDefinition[]
  /** The value of the `plugins.active` setting. */
  active: readonly ActivePluginRef[]
}

export interface PluginHost {
  /**
   * Activates plugins in dependency order. A plugin that fails is rolled back and reported, and the
   * site carries on without it, so one bad plugin cannot stop the site from booting.
   */
  load(options: LoadOptions): Promise<PluginStatus[]>
  statuses(): PluginStatus[]
  /** The services active plugins asked to offer for signing in, in the order of `socialProviders`. */
  socialSignIn(): SocialProvider[]
  /** Tears down active plugins in reverse order. To apply new settings, build a fresh host and swap. */
  dispose(): Promise<void>
}

const DEFAULT_SETUP_TIMEOUT_MS = 10_000

const definitionSchema = z.object({
  slug: identifierSchema,
  name: z.string().min(1).max(200),
  version: z.string().min(1).max(64),
  apiVersion: z.number().int().positive(),
  dependencies: z.array(identifierSchema).optional(),
})

const errorMessage = (error: unknown): string =>
  error instanceof z.ZodError
    ? error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')
    : error instanceof Error
      ? error.message
      : String(error)

const consoleLogger = (slug: string): PluginLogger => ({
  info: (message, ...details) => console.info(`[plugin:${slug}] ${message}`, ...details),
  warn: (message, ...details) => console.warn(`[plugin:${slug}] ${message}`, ...details),
  error: (message, ...details) => console.error(`[plugin:${slug}] ${message}`, ...details),
})

async function withTimeout(work: () => unknown, timeoutMs: number, label: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    )
  })
  try {
    await Promise.race([(async () => work())(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

interface ActivePlugin {
  definition: PluginDefinition
  close(): void
}

export function createPluginHost(options: PluginHostOptions): PluginHost {
  const {
    hooks,
    content,
    setupTimeoutMs = DEFAULT_SETUP_TIMEOUT_MS,
    createLogger = consoleLogger,
  } = options

  const statuses = new Map<string, PluginStatus>()
  const activeInOrder: ActivePlugin[] = []
  // Who asked for which sign-in services, so a plugin that fails or goes takes its own with it.
  const signIn = new Map<string, Set<SocialProvider>>()
  let loaded = false

  const setStatus = (
    slug: string,
    version: string | null,
    state: PluginState,
    message: string | null,
  ) => {
    statuses.set(slug, { slug, version, state, message })
  }

  const activate = async (definition: PluginDefinition, rawOptions: unknown) => {
    const { slug, version } = definition
    const scopedHooks = hooks.scoped(slug)
    const scopedContent = content.scoped(slug)
    let closed = false
    const auth: AuthApi = {
      enableSocialSignIn(provider) {
        if (closed) throw new Error('This plugin is no longer active')
        if (!isSocialProvider(provider)) {
          throw new Error(
            `"${String(provider)}" isn't a service this site can sign in with: use one of ${socialProviders.join(', ')}`,
          )
        }
        const mine = signIn.get(slug) ?? new Set()
        mine.add(provider)
        signIn.set(slug, mine)
      },
    }
    const close = () => {
      closed = true
      scopedHooks.close()
      scopedContent.close()
      signIn.delete(slug)
    }
    try {
      const parsedOptions = definition.options
        ? await definition.options.parseAsync(rawOptions)
        : rawOptions
      await withTimeout(
        () =>
          definition.setup({
            slug,
            options: parsedOptions,
            hooks: scopedHooks.api,
            content: scopedContent.api,
            auth,
            log: createLogger(slug),
          }),
        setupTimeoutMs,
        'Setup',
      )
      activeInOrder.push({ definition, close })
      setStatus(slug, version, 'active', null)
    } catch (error) {
      // Closing also refuses registrations from a setup that outlived its timeout.
      close()
      setStatus(slug, version, 'failed', errorMessage(error))
    }
  }

  return {
    async load({ installed, active }) {
      if (loaded) throw new Error('This plugin host has already loaded. Create a new one instead.')
      loaded = true

      const available = new Map<string, PluginDefinition>()
      for (const candidate of installed as readonly PluginDefinition[]) {
        const parsed = definitionSchema.safeParse(candidate)
        const slug = parsed.success ? candidate.slug : String(candidate?.slug ?? 'unknown')
        if (!parsed.success) {
          setStatus(
            slug,
            null,
            'failed',
            `Invalid plugin definition. ${errorMessage(parsed.error)}`,
          )
        } else if (available.has(slug)) {
          setStatus(slug, candidate.version, 'failed', 'Two installed plugins use this slug')
          available.delete(slug)
        } else if (!statuses.has(slug)) {
          available.set(slug, candidate)
        }
      }

      // The first entry wins if settings somehow list a plugin twice.
      const requested = new Map<string, ActivePluginRef>()
      for (const ref of active) {
        if (!requested.has(ref.slug)) requested.set(ref.slug, ref)
      }

      // Order by dependencies, noting cycles for the second pass.
      const order: string[] = []
      const visited = new Set<string>()
      const inCycle = new Set<string>()
      const visit = (slug: string, path: string[]) => {
        const seenAt = path.indexOf(slug)
        if (seenAt !== -1) {
          for (const member of path.slice(seenAt)) inCycle.add(member)
          return
        }
        if (visited.has(slug)) return
        visited.add(slug)
        for (const dependency of available.get(slug)?.dependencies ?? []) {
          if (requested.has(dependency)) visit(dependency, [...path, slug])
        }
        order.push(slug)
      }
      for (const slug of requested.keys()) visit(slug, [])

      for (const slug of order) {
        const definition = available.get(slug)
        if (!definition) {
          // A plugin that failed validation above has already been reported.
          if (!statuses.has(slug)) setStatus(slug, null, 'missing', 'Not installed')
          continue
        }
        const { version } = definition
        if (definition.apiVersion !== SDK_API_VERSION) {
          setStatus(
            slug,
            version,
            'failed',
            `Built for SDK API ${definition.apiVersion}, but this site runs ${SDK_API_VERSION}`,
          )
          continue
        }
        if (inCycle.has(slug)) {
          setStatus(slug, version, 'blocked', 'Part of a circular plugin dependency')
          continue
        }
        const unmet = (definition.dependencies ?? []).filter(
          (dependency) => statuses.get(dependency)?.state !== 'active',
        )
        if (unmet.length > 0) {
          setStatus(slug, version, 'blocked', `Requires inactive plugins: ${unmet.join(', ')}`)
          continue
        }
        await activate(definition, requested.get(slug)?.options ?? {})
      }

      return Array.from(statuses.values())
    },

    statuses: () => Array.from(statuses.values()),

    socialSignIn() {
      const asked = new Set([...signIn.values()].flatMap((each) => [...each]))
      return socialProviders.filter((provider) => asked.has(provider))
    },

    async dispose() {
      while (activeInOrder.length > 0) {
        const plugin = activeInOrder.pop()
        if (!plugin) break
        const { slug } = plugin.definition
        try {
          if (plugin.definition.teardown) {
            const teardown = plugin.definition.teardown.bind(plugin.definition)
            await withTimeout(teardown, setupTimeoutMs, 'Teardown')
          }
        } catch (error) {
          createLogger(slug).error(`Teardown failed: ${errorMessage(error)}`)
        } finally {
          plugin.close()
          statuses.delete(slug)
        }
      }
    },
  }
}
