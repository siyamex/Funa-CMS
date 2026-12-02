import { describe, expect, test } from 'bun:test'
import { checkThemeFit, importedModules, type PluginManifest, readManifest } from '../src'

const base = (theme?: PluginManifest['requires']['theme']): PluginManifest => {
  const { manifest } = readManifest(
    JSON.stringify({
      slug: 'menus-plus',
      name: 'Menus plus',
      version: '1.0.0',
      apiVersion: 1,
      server: 'server.js',
      ...(theme ? { requires: { theme } } : {}),
    }),
  )
  if (!manifest) throw new Error('bad manifest')
  return manifest
}
const harbor = {
  slug: 'harbor',
  name: 'Harbor',
  menus: { primary: 'Main menu', footer: 'Footer' },
  category: 'business' as const,
  rtl: true,
}

describe('how a plugin fits the theme', () => {
  test('a plugin that asks nothing of the theme suits any', () => {
    expect(checkThemeFit(base(), harbor).map((check) => check.status)).toEqual(['pass'])
  })

  test('missing menus, right to left and the kind of theme are warnings, with what to do', () => {
    const checks = checkThemeFit(
      base({ menus: ['primary', 'social'], rtl: true, categories: ['shop'] }),
      { ...harbor, rtl: false },
    )
    expect(checks.map((check) => [check.title, check.status])).toEqual([
      ['Menu locations', 'warn'],
      ['Right to left', 'warn'],
      ['Kind of theme', 'warn'],
    ])
    expect(checks[0]?.detail).toContain('“social”')
    expect(checks[0]?.detail).toContain('it has primary, footer')
    expect(checks[0]?.fix).toContain('Menu element')
  })

  test('a theme with all it asks for passes', () => {
    const checks = checkThemeFit(base({ menus: ['footer'], rtl: true }), harbor)
    expect(checks.every((check) => check.status === 'pass')).toBe(true)
  })
})

describe('reading what code imports', () => {
  test('static, dynamic and side-effect imports, and require', () => {
    expect(
      importedModules(
        `import a from 'x'\nimport { b } from "./y.js"\nimport 'z'\nconst c = await import('w')\nrequire('v')`,
      ).sort(),
    ).toEqual(['./y.js', 'v', 'w', 'x', 'z'])
  })
})
