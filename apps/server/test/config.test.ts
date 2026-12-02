import { describe, expect, test } from 'bun:test'
import { ConfigError, parseConfig } from '../src/config'
import { parseStorageEnv } from '../src/media/config'

const valid = {
  AUTH_SECRET: 'x'.repeat(32),
  BASE_URL: 'https://example.com/',
}

const errorFrom = (env: Record<string, unknown>) => {
  try {
    parseConfig(env)
  } catch (error) {
    return error as Error
  }
  throw new Error('Expected parseConfig to throw')
}

describe('parseConfig', () => {
  test('applies safe defaults', () => {
    const config = parseConfig(valid)
    expect(config.baseUrl).toBe('https://example.com')
    expect(config.trustedOrigins).toEqual(['https://example.com'])
    expect(config.allowRegistration).toBe(false)
    expect(config.setupToken).toBeNull()
  })

  test('reads extra origins, ignoring paths and spacing', () => {
    const config = parseConfig({
      ...valid,
      TRUSTED_ORIGINS: ' https://admin.example.com/panel , http://localhost:5173,',
    })
    expect(config.trustedOrigins).toEqual([
      'https://example.com',
      'https://admin.example.com',
      'http://localhost:5173',
    ])
  })

  test('treats empty values from a .env file as unset', () => {
    const config = parseConfig({
      ...valid,
      SETUP_TOKEN: '',
      ALLOW_REGISTRATION: '',
      TRUSTED_ORIGINS: '',
    })
    expect(config.setupToken).toBeNull()
    expect(config.allowRegistration).toBe(false)
  })

  test('registration only opens on an explicit true', () => {
    expect(parseConfig({ ...valid, ALLOW_REGISTRATION: 'true' }).allowRegistration).toBe(true)
    expect(errorFrom({ ...valid, ALLOW_REGISTRATION: 'yes' })).toBeInstanceOf(ConfigError)
  })

  test.each([
    ['a missing secret', { BASE_URL: valid.BASE_URL }, 'AUTH_SECRET'],
    ['a short secret', { ...valid, AUTH_SECRET: 'short' }, 'AUTH_SECRET'],
    ['a missing URL', { AUTH_SECRET: valid.AUTH_SECRET }, 'BASE_URL'],
    ['a non-http URL', { ...valid, BASE_URL: 'javascript:alert(1)' }, 'BASE_URL'],
    ['a bad origin', { ...valid, TRUSTED_ORIGINS: 'not a url' }, 'TRUSTED_ORIGINS'],
    ['a short setup token', { ...valid, SETUP_TOKEN: 'short' }, 'SETUP_TOKEN'],
  ])('rejects %s and names the variable', (_label, env, variable) => {
    const error = errorFrom(env)
    expect(error).toBeInstanceOf(ConfigError)
    expect(error.message).toContain(variable)
  })

  test('error messages never contain the secret values', () => {
    const message = errorFrom({
      AUTH_SECRET: 'tooshortsecret',
      BASE_URL: 'ftp://user:hunter2@host',
    }).message
    expect(message).not.toContain('tooshortsecret')
    expect(message).not.toContain('hunter2')
  })
})

describe('media settings in parseConfig', () => {
  test('defaults to 20 MB uploads served from this server', () => {
    expect(parseConfig(valid).media).toEqual({ maxUploadBytes: 20 * 1024 * 1024, publicUrl: null })
  })

  test('reads the upload limit and a CDN address without its trailing slash', () => {
    const config = parseConfig({
      ...valid,
      MEDIA_MAX_UPLOAD_MB: '5',
      MEDIA_PUBLIC_URL: 'https://cdn.example.com/uploads/',
    })
    expect(config.media).toEqual({
      maxUploadBytes: 5 * 1024 * 1024,
      publicUrl: 'https://cdn.example.com/uploads',
    })
  })

  test('refuses limits outside 1 to 100 MB and non-web addresses', () => {
    for (const value of ['0', '101', '2.5', 'lots']) {
      expect(errorFrom({ ...valid, MEDIA_MAX_UPLOAD_MB: value }).message).toContain(
        'MEDIA_MAX_UPLOAD_MB',
      )
    }
    expect(errorFrom({ ...valid, MEDIA_PUBLIC_URL: 'javascript:alert(1)' }).message).toContain(
      'MEDIA_PUBLIC_URL',
    )
  })
})

describe('sign-in services in parseConfig', () => {
  test('each service’s keys are read, a missing half is null, and Microsoft takes any account', () => {
    const { social } = parseConfig({
      ...valid,
      GOOGLE_CLIENT_ID: ' google-id ',
      GOOGLE_CLIENT_SECRET: 'google-secret',
      GITHUB_CLIENT_ID: 'github-id',
      DISCORD_CLIENT_SECRET: '',
    })
    expect(social.google).toEqual({ clientId: 'google-id', clientSecret: 'google-secret' })
    expect(social.github).toEqual({ clientId: 'github-id', clientSecret: null })
    expect(social.discord).toEqual({ clientId: null, clientSecret: null })
    expect(social.microsoft).toEqual({ clientId: null, clientSecret: null, tenantId: 'common' })
    expect(
      parseConfig({ ...valid, MICROSOFT_TENANT_ID: 'organizations' }).social.microsoft.tenantId,
    ).toBe('organizations')
  })

  test('a key pasted with a space, or a tenant that isn’t one, is named without its value', () => {
    const spaced = errorFrom({ ...valid, FACEBOOK_CLIENT_SECRET: 'two words-secret-value' })
    expect(spaced).toBeInstanceOf(ConfigError)
    expect(spaced.message).toContain('FACEBOOK_CLIENT_SECRET')
    expect(spaced.message).not.toContain('secret-value')
    expect(errorFrom({ ...valid, MICROSOFT_TENANT_ID: 'https://evil' }).message).toContain(
      'MICROSOFT_TENANT_ID',
    )
  })
})

describe('parseStorageEnv', () => {
  const s3 = {
    MEDIA_STORAGE: 's3',
    S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
    S3_BUCKET: 'media',
    S3_ACCESS_KEY_ID: 'key-id',
    S3_SECRET_ACCESS_KEY: 'super-secret-value',
  }
  const storageError = (env: Record<string, unknown>) => {
    try {
      parseStorageEnv(env)
    } catch (error) {
      return error as Error
    }
    throw new Error('Expected parseStorageEnv to throw')
  }

  test('leaves the choice to the platform when nothing is set, keeping the folder', () => {
    expect(parseStorageEnv({})).toEqual({ kind: 'unset', dir: null })
    expect(parseStorageEnv({ MEDIA_STORAGE: '', MEDIA_DIR: '/srv/media' })).toEqual({
      kind: 'unset',
      dir: '/srv/media',
    })
    expect(parseStorageEnv({ MEDIA_STORAGE: 'local', MEDIA_DIR: '/srv/media' })).toEqual({
      kind: 'local',
      dir: '/srv/media',
    })
  })

  test('reads S3 settings, with path-style URLs and the auto region by default', () => {
    expect(parseStorageEnv(s3)).toEqual({
      kind: 's3',
      options: {
        endpoint: s3.S3_ENDPOINT,
        bucket: 'media',
        accessKeyId: 'key-id',
        secretAccessKey: 'super-secret-value',
        region: 'auto',
        forcePathStyle: true,
      },
    })
    const virtualHosted = parseStorageEnv({
      ...s3,
      S3_REGION: 'eu-west-1',
      S3_FORCE_PATH_STYLE: 'false',
    })
    expect(virtualHosted.kind === 's3' && virtualHosted.options).toMatchObject({
      region: 'eu-west-1',
      forcePathStyle: false,
    })
  })

  test('names every missing S3 variable, and never prints the secret', () => {
    const error = storageError({ MEDIA_STORAGE: 's3', S3_SECRET_ACCESS_KEY: 'super-secret-value' })
    expect(error).toBeInstanceOf(ConfigError)
    for (const name of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID']) {
      expect(error.message).toContain(name)
    }
    expect(error.message).not.toContain('S3_SECRET_ACCESS_KEY')
    expect(error.message).not.toContain('super-secret-value')
  })

  test('refuses unknown values', () => {
    expect(storageError({ MEDIA_STORAGE: 'ftp' }).message).toContain('MEDIA_STORAGE')
    expect(storageError({ ...s3, S3_ENDPOINT: 'file:///etc' }).message).toContain('S3_ENDPOINT')
    expect(storageError({ ...s3, S3_FORCE_PATH_STYLE: 'yes' }).message).toContain(
      'S3_FORCE_PATH_STYLE',
    )
  })
})
