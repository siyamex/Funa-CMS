import { type SocialProvider, socialProviderInfo, socialProviders } from '@funa-cms/shared'
import { z } from 'zod'

const MIN_SECRET_LENGTH = 32
const MIN_SETUP_TOKEN_LENGTH = 16
/** Workers refuse request bodies over 100 MB on most plans, and the file is held in memory. */
const MAX_UPLOAD_MB = 100
/** Leaves room within a Worker's 128 MB for the upload, its copy in memory and the resizing work. */
const DEFAULT_UPLOAD_MB = 20

/** Unset, and set to an empty string in a `.env` file, mean the same thing. */
const blankToUndefined = (value: unknown) => (value === '' ? undefined : value)

const originSchema = z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin)

const envSchema = z.object({
  AUTH_SECRET: z.preprocess(
    blankToUndefined,
    z.string({ error: 'is required' }).min(MIN_SECRET_LENGTH, {
      error: `must be at least ${MIN_SECRET_LENGTH} characters`,
    }),
  ),
  BASE_URL: z.preprocess(
    blankToUndefined,
    z.url({ protocol: /^https?$/, error: 'must be an http or https URL' }),
  ),
  TRUSTED_ORIGINS: z.preprocess(
    blankToUndefined,
    z
      .string()
      .optional()
      .transform((value) =>
        (value ?? '')
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(originSchema)),
  ),
  ALLOW_REGISTRATION: z.preprocess(
    blankToUndefined,
    z.enum(['true', 'false'], { error: 'must be true or false' }).default('false'),
  ),
  SETUP_TOKEN: z.preprocess(
    blankToUndefined,
    z
      .string()
      .min(MIN_SETUP_TOKEN_LENGTH, {
        error: `must be at least ${MIN_SETUP_TOKEN_LENGTH} characters`,
      })
      .optional(),
  ),
  MEDIA_MAX_UPLOAD_MB: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'must be a number' })
      .int({ error: 'must be a whole number' })
      .min(1, { error: 'must be at least 1' })
      .max(MAX_UPLOAD_MB, { error: `must be at most ${MAX_UPLOAD_MB}` })
      .default(DEFAULT_UPLOAD_MB),
  ),
  MAIL_PROVIDER: z.preprocess(
    blankToUndefined,
    z
      .enum(['none', 'resend', 'postmark', 'log'], {
        error: 'must be none, resend, postmark or log',
      })
      .default('none'),
  ),
  MAIL_API_KEY: z.preprocess(blankToUndefined, z.string().min(8).max(500).optional()),
  MAIL_FROM: z.preprocess(blankToUndefined, z.string().min(3).max(320).optional()),
  MEDIA_PUBLIC_URL: z.preprocess(
    blankToUndefined,
    z.url({ protocol: /^https?$/, error: 'must be an http or https URL' }).optional(),
  ),
})

export interface ServerConfig {
  authSecret: string
  /** The site's public URL, without a trailing slash. */
  baseUrl: string
  /** Every origin allowed to call the API with credentials, including the site's own. */
  trustedOrigins: string[]
  /** Whether visitors may create their own accounts. Off by default. */
  allowRegistration: boolean
  /** Proves the person creating the first admin is the one deploying. Null disables setup. */
  setupToken: string | null
  /** How the server sends email, such as notices of form submissions. Null sends none. */
  mail: {
    provider: 'resend' | 'postmark' | 'log'
    apiKey: string | null
    from: string | null
  } | null
  media: {
    maxUploadBytes: number
    /**
     * Where visitors fetch files from, such as a CDN or a public bucket, without a trailing slash.
     * Null serves them from this server's `/media/` path.
     */
    publicUrl: string | null
  }
  /**
   * Each sign-in service's app, from `<NAME>_CLIENT_ID` and `<NAME>_CLIENT_SECRET`. A half that's
   * missing is null, so the admin can say which. Never sent to the browser, nor logged.
   */
  social: Record<SocialProvider, SocialCredentials>
}

export interface SocialCredentials {
  clientId: string | null
  clientSecret: string | null
  /** Microsoft's directory: `common` for any account, or one organisation's. */
  tenantId?: string
}

/** Whether a service has both halves of its app, so it can be offered. */
export const hasCredentials = (
  credentials: SocialCredentials,
): credentials is SocialCredentials & { clientId: string; clientSecret: string } =>
  credentials.clientId !== null && credentials.clientSecret !== null

/** A credential from the environment: text without spaces, or null when it's missing or blank. */
function credential(env: Record<string, unknown>, name: string): string | null {
  const value = env[name]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (trimmed.length > 500 || /\s/.test(trimmed)) {
    throw new ConfigError(
      `Invalid server configuration:\n  ${name} must be one value, without spaces`,
    )
  }
  return trimmed
}

function socialFromEnv(env: Record<string, unknown>): Record<SocialProvider, SocialCredentials> {
  const tenant = credential(env, 'MICROSOFT_TENANT_ID') ?? 'common'
  if (!/^[A-Za-z0-9.-]{1,100}$/.test(tenant)) {
    throw new ConfigError(
      'Invalid server configuration:\n  MICROSOFT_TENANT_ID must be common, organizations, consumers or a tenant id',
    )
  }
  return Object.fromEntries(
    socialProviders.map((provider) => {
      const prefix = socialProviderInfo[provider].env
      return [
        provider,
        {
          clientId: credential(env, `${prefix}_CLIENT_ID`),
          clientSecret: credential(env, `${prefix}_CLIENT_SECRET`),
          ...(provider === 'microsoft' ? { tenantId: tenant } : {}),
        },
      ]
    }),
  ) as Record<SocialProvider, SocialCredentials>
}

/** Reports the variable names and rules only, so secrets never reach the logs. */
export class ConfigError extends Error {
  override name = 'ConfigError'
}

export function parseConfig(env: Record<string, unknown>): ServerConfig {
  const result = envSchema.safeParse(env)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')} ${issue.message}`,
    )
    throw new ConfigError(`Invalid server configuration:\n${problems.join('\n')}`)
  }
  const {
    AUTH_SECRET,
    BASE_URL,
    TRUSTED_ORIGINS,
    ALLOW_REGISTRATION,
    SETUP_TOKEN,
    MEDIA_MAX_UPLOAD_MB,
    MEDIA_PUBLIC_URL,
    MAIL_PROVIDER,
    MAIL_API_KEY,
    MAIL_FROM,
  } = result.data
  // A provider that sends needs a key to send with and an address to send from.
  if (
    (MAIL_PROVIDER === 'resend' || MAIL_PROVIDER === 'postmark') &&
    (!MAIL_API_KEY || !MAIL_FROM)
  ) {
    throw new ConfigError(
      `Invalid server configuration:\n  MAIL_API_KEY and MAIL_FROM are required for MAIL_PROVIDER=${MAIL_PROVIDER}`,
    )
  }
  return {
    authSecret: AUTH_SECRET,
    baseUrl: BASE_URL.replace(/\/+$/, ''),
    trustedOrigins: [...new Set([new URL(BASE_URL).origin, ...TRUSTED_ORIGINS])],
    allowRegistration: ALLOW_REGISTRATION === 'true',
    setupToken: SETUP_TOKEN ?? null,
    media: {
      maxUploadBytes: MEDIA_MAX_UPLOAD_MB * 1024 * 1024,
      publicUrl: MEDIA_PUBLIC_URL?.replace(/\/+$/, '') ?? null,
    },
    mail:
      MAIL_PROVIDER === 'none'
        ? null
        : { provider: MAIL_PROVIDER, apiKey: MAIL_API_KEY ?? null, from: MAIL_FROM ?? null },
    social: socialFromEnv(env),
  }
}
