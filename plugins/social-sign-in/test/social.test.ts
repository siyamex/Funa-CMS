import { describe, expect, test } from 'bun:test'
import {
  createContentRegistry,
  createCoreValidators,
  createHookEngine,
  createPluginHost,
} from '@funa-cms/core-sdk'
import {
  chosenProviders,
  defaultSocialSignInOptions,
  socialSignInOptionsSchema,
} from '../src/options'
import { socialSignInPlugin } from '../src/server'

const load = async (options: Record<string, unknown>) => {
  const content = createContentRegistry()
  const hooks = createHookEngine({ validators: createCoreValidators(content) })
  const host = createPluginHost({
    hooks,
    content,
    createLogger: () => ({ info() {}, warn() {}, error() {} }),
  })
  const statuses = await host.load({
    installed: [socialSignInPlugin],
    active: [{ slug: 'social-sign-in', options }],
  })
  return { host, statuses }
}

describe('the settings', () => {
  test('every service starts off, and one missing from an older version is filled in', () => {
    expect(defaultSocialSignInOptions.providers).toEqual({
      google: false,
      github: false,
      microsoft: false,
      facebook: false,
      discord: false,
    })
    expect(
      socialSignInOptionsSchema.parse({ providers: { github: true } }).providers,
    ).toMatchObject({ github: true, google: false, discord: false })
  })

  test('only true or false is taken, and the services are listed in the usual order', () => {
    expect(socialSignInOptionsSchema.safeParse({ providers: { google: 'yes' } }).success).toBe(
      false,
    )
    const options = socialSignInOptionsSchema.parse({
      providers: { discord: true, google: true, microsoft: true },
    })
    expect(chosenProviders(options)).toEqual(['google', 'microsoft', 'discord'])
  })
})

describe('the plugin', () => {
  test('asks the site to offer the services turned on', async () => {
    const { host, statuses } = await load({ providers: { github: true, facebook: true } })
    expect(statuses[0]?.state).toBe('active')
    expect(host.socialSignIn()).toEqual(['github', 'facebook'])
  })

  test('asks for nothing until a service is turned on', async () => {
    const { host } = await load({})
    expect(host.socialSignIn()).toEqual([])
  })

  test('settings it can’t read stop it, rather than offering something unexpected', async () => {
    const { host, statuses } = await load({ providers: { google: 1 } })
    expect(statuses[0]?.state).toBe('failed')
    expect(host.socialSignIn()).toEqual([])
  })
})
