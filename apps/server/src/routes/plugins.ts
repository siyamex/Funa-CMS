import { commonQueries } from '@funa-cms/db/common'
import {
  settingsDefaults,
  settingsSchemas,
  socialProviderInfo,
  socialProviders,
} from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { hasCredentials } from '../config'
import { ApiError } from '../errors'
import { type AppEnv, currentActor, requireCapability } from '../middleware'
import { checkPackage } from '../plugin-uploads/check'
import { InstallError } from '../plugin-uploads/store'
import type { Runtime } from '../runtime'
import { updateSetting } from '../services/settings'
import { applyStarter, listStarters } from '../services/starters'
import { validate } from '../validation'
import { waitUntilFor } from './wait-until'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** The package sent as `file` in multipart form data, read whole. */
async function packageBytes(c: Context<AppEnv>): Promise<Uint8Array> {
  if (!/^multipart\/form-data\s*;/i.test(c.req.header('content-type') ?? '')) {
    throw new ApiError(415, 'expected_multipart', 'Send the plugin as multipart/form-data')
  }
  let body: Record<string, string | File | (string | File)[]>
  try {
    body = await c.req.parseBody({ all: true })
  } catch {
    throw new ApiError(400, 'invalid_multipart', 'The upload could not be read')
  }
  const file = body['file']
  if (!(file instanceof File)) {
    throw new ApiError(400, 'file_required', 'Attach the plugin’s .zip in the "file" field')
  }
  if (file.size === 0) throw new ApiError(400, 'empty_file', 'The file is empty')
  return new Uint8Array(await file.arrayBuffer())
}

async function activeSlugs(runtime: Runtime): Promise<string[]> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'plugins.active'))
  const parsed = settingsSchemas['plugins.active'].safeParse(row?.value ?? [])
  return (parsed.success ? parsed.data : settingsDefaults['plugins.active']).map(
    (each) => each.slug,
  )
}

/** What a package is checked against: this server, its plugins, and which are on. */
async function contextFor(runtime: Runtime) {
  const store = runtime.pluginUploads
  const uploaded = store ? await store.list() : []
  const uploadedSlugs = new Set(uploaded.map((each) => each.slug))
  const active = new Set(await activeSlugs(runtime))
  const states = new Map(runtime.plugins.statuses().map((status) => [status.slug, status.state]))
  return {
    platform: store?.platform ?? ('workers' as const),
    installsAllowed: store?.installsAllowed ?? false,
    codePlugins: runtime.installedPlugins
      .filter((plugin) => !uploadedSlugs.has(plugin.slug))
      .map(({ slug, name }) => ({ slug, name })),
    uploaded,
    available: runtime.installedPlugins.map(({ slug, name }) => ({
      slug,
      name,
      active: active.has(slug) && states.get(slug) === 'active',
    })),
  }
}

/**
 * The plugins installed, with code or by upload, and how each is doing; checking an uploaded package;
 * installing it where this server allows that; and removing one that was uploaded. Uploaded code runs
 * with the site's full access, so all of it is for those who manage plugins and may write code.
 */
export const pluginRoutes = new Hono<AppEnv>()
  // Starter content that active plugins offer, and applying one. Applying publishes pages and changes
  // settings, so it needs both.
  .get('/starters', requireCapability('settings.manage'), async (c) =>
    c.json({ items: await listStarters({ runtime: c.get('runtime') }) }),
  )
  .post(
    '/:slug/starter',
    requireCapability('plugin.manage'),
    requireCapability('settings.manage'),
    validate('json', z.strictObject({ language: z.string().min(2).max(35) })),
    async (c) =>
      c.json(
        await applyStarter(
          { runtime: c.get('runtime'), actor: currentActor(c), waitUntil: waitUntilFor(c) },
          c.req.param('slug'),
          c.req.valid('json').language,
        ),
      ),
  )
  .get('/', requireCapability('plugin.manage'), async (c) => {
    const runtime = c.get('runtime')
    const store = runtime.pluginUploads
    const uploaded = store ? await store.list() : []
    const uploadedSlugs = new Set(uploaded.map((each) => each.slug))
    const statuses = new Map(runtime.plugins.statuses().map((status) => [status.slug, status]))
    const loaded = new Set(runtime.installedPlugins.map((plugin) => plugin.slug))
    return c.json({
      items: [
        ...runtime.installedPlugins.map(({ slug, name, version }) => ({
          slug,
          name,
          version,
          source: uploadedSlugs.has(slug) ? ('upload' as const) : ('code' as const),
          state: statuses.get(slug)?.state ?? ('inactive' as const),
          message: statuses.get(slug)?.message ?? null,
        })),
        // Uploaded, but its code wouldn't load: listed, so it can be removed or replaced.
        ...uploaded
          .filter((each) => !loaded.has(each.slug))
          .map(({ slug, name, version }) => ({
            slug,
            name,
            version,
            source: 'upload' as const,
            state: 'failed' as const,
            message:
              runtime.uploadProblems.find((problem) => problem.slug === slug)?.message ??
              'It didn’t load.',
          })),
      ],
      uploads: {
        platform: store?.platform ?? ('workers' as const),
        installsAllowed: store?.installsAllowed ?? false,
      },
    })
  })
  /**
   * Where each sign-in service stands: whether a plugin asked for it, whether its app's keys are on the
   * server (naming the variables that are missing, never their values) and what to set up at the
   * service. For the settings of a plugin that offers them.
   */
  .get('/social-sign-in', requireCapability('plugin.manage'), (c) => {
    const { config, plugins } = c.get('runtime')
    const asked = new Set(plugins.socialSignIn())
    return c.json({
      signUp: config.allowRegistration,
      providers: socialProviders.map((id) => {
        const info = socialProviderInfo[id]
        const credentials = config.social[id]
        const configured = hasCredentials(credentials)
        return {
          id,
          name: info.name,
          requested: asked.has(id),
          configured,
          offered: configured && asked.has(id),
          missing: [
            ...(credentials.clientId === null ? [`${info.env}_CLIENT_ID`] : []),
            ...(credentials.clientSecret === null ? [`${info.env}_CLIENT_SECRET`] : []),
          ],
          callbackUrl: `${config.baseUrl}/api/auth/callback/${id}`,
          console: info.console,
        }
      }),
    })
  })
  .post(
    '/check',
    requireCapability('plugin.manage'),
    requireCapability('code.manage'),
    async (c) => {
      const runtime = c.get('runtime')
      const { report } = await checkPackage(await packageBytes(c), await contextFor(runtime))
      return c.json(report)
    },
  )
  .post(
    '/install',
    requireCapability('plugin.manage'),
    requireCapability('code.manage'),
    async (c) => {
      const runtime = c.get('runtime')
      const store = runtime.pluginUploads
      const { report, files } = await checkPackage(await packageBytes(c), await contextFor(runtime))
      if (!report.installable || !report.manifest || !files || !store) {
        return c.json(
          {
            error: {
              code: 'not_installable',
              message: report.installNote ?? 'The plugin doesn’t fit this site yet.',
            },
            report,
          },
          422,
        )
      }
      try {
        const plugin = await store.install(report.manifest, files)
        runtime.requestReload()
        return c.json({ plugin, report }, 201)
      } catch (error) {
        if (!(error instanceof InstallError)) throw error
        return c.json(
          {
            error: { code: 'install_failed', message: error.message },
            report: {
              ...report,
              fits: false,
              installable: false,
              checks: [
                ...report.checks,
                {
                  status: 'fail' as const,
                  title: 'Installing',
                  detail: error.message,
                  fix: error.fix,
                },
              ],
            },
          },
          422,
        )
      }
    },
  )
  .delete(
    '/uploaded/:slug',
    requireCapability('plugin.manage'),
    requireCapability('code.manage'),
    async (c) => {
      const runtime = c.get('runtime')
      const slug = c.req.param('slug')
      const store = runtime.pluginUploads
      if (!SLUG.test(slug) || !store) {
        throw new ApiError(404, 'plugin_not_found', 'There is no uploaded plugin of that name')
      }
      // Off first, so the site never runs a plugin whose files are gone.
      const { db, schema } = commonQueries(runtime.handle)
      const [row] = await db
        .select({ value: schema.settings.value })
        .from(schema.settings)
        .where(eq(schema.settings.key, 'plugins.active'))
      const parsed = settingsSchemas['plugins.active'].safeParse(row?.value ?? [])
      const list = parsed.success ? parsed.data : []
      if (list.some((each) => each.slug === slug)) {
        await updateSetting(
          { runtime, actor: currentActor(c), waitUntil: waitUntilFor(c) },
          'plugins.active',
          list.filter((each) => each.slug !== slug),
        )
      }
      if (!(await store.remove(slug))) {
        throw new ApiError(404, 'plugin_not_found', 'There is no uploaded plugin of that name')
      }
      runtime.requestReload()
      return c.body(null, 204)
    },
  )
