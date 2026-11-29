import { z } from 'zod'
import { ConfigError } from '../config'
import type { S3StorageOptions } from './storage-s3'

const blank = (value: unknown) => (value === '' ? undefined : value)
const optionalText = z.preprocess(blank, z.string().optional())

const storageEnvSchema = z.object({
  MEDIA_STORAGE: z.preprocess(
    blank,
    z.enum(['local', 's3'], { error: 'must be local or s3' }).optional(),
  ),
  MEDIA_DIR: optionalText,
  S3_ENDPOINT: z.preprocess(
    blank,
    z.url({ protocol: /^https?$/, error: 'must be an http or https URL' }).optional(),
  ),
  S3_BUCKET: optionalText,
  S3_REGION: optionalText,
  S3_ACCESS_KEY_ID: optionalText,
  S3_SECRET_ACCESS_KEY: optionalText,
  S3_FORCE_PATH_STYLE: z.preprocess(
    blank,
    z.enum(['true', 'false'], { error: 'must be true or false' }).optional(),
  ),
})

export type StorageChoice =
  | { kind: 'local'; dir: string | null }
  | { kind: 's3'; options: Omit<S3StorageOptions, 'fetch'> }
  /** `dir` is for Bun, which stores locally when nothing is chosen. */
  | { kind: 'unset'; dir: string | null }

/**
 * Reads which storage to use. Like `parseConfig`, errors name variables and never echo their values.
 * The platform decides what `unset` means: Bun stores on its own disk, a Worker looks for R2.
 */
export function parseStorageEnv(env: Record<string, unknown>): StorageChoice {
  const result = storageEnvSchema.safeParse(env)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')} ${issue.message}`,
    )
    throw new ConfigError(`Invalid media storage configuration:\n${problems.join('\n')}`)
  }
  const values = result.data
  const dir = values.MEDIA_DIR ?? null
  if (values.MEDIA_STORAGE === 'local') return { kind: 'local', dir }
  if (values.MEDIA_STORAGE !== 's3') return { kind: 'unset', dir }

  const required = {
    S3_ENDPOINT: values.S3_ENDPOINT,
    S3_BUCKET: values.S3_BUCKET,
    S3_ACCESS_KEY_ID: values.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: values.S3_SECRET_ACCESS_KEY,
  }
  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([name]) => `  ${name} is required when MEDIA_STORAGE is s3`)
  if (missing.length > 0) {
    throw new ConfigError(`Invalid media storage configuration:\n${missing.join('\n')}`)
  }
  return {
    kind: 's3',
    options: {
      endpoint: required.S3_ENDPOINT as string,
      bucket: required.S3_BUCKET as string,
      accessKeyId: required.S3_ACCESS_KEY_ID as string,
      secretAccessKey: required.S3_SECRET_ACCESS_KEY as string,
      // R2's S3 endpoint and most S3-compatible services accept "auto" or ignore the region.
      region: values.S3_REGION ?? 'auto',
      forcePathStyle: values.S3_FORCE_PATH_STYLE !== 'false',
    },
  }
}
