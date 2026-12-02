import {
  checkApiVersion,
  checkDependencies,
  checkHooks,
  checkPlatform,
  checkServerCode,
  PLUGIN_MANIFEST,
  PLUGIN_PACKAGE_LIMITS,
  type PluginCheck,
  type PluginManifest,
  type PluginPlatform,
  readManifest,
} from '@funa-cms/core-sdk'
import { readZip, unwrapFolder, ZipError } from './zip'

export interface PackageContext {
  platform: PluginPlatform
  /** Whether this server installs uploaded plugins at all. */
  installsAllowed: boolean
  /** Plugins installed with the site's code, which an upload can't replace. */
  codePlugins: readonly { slug: string; name: string }[]
  /** Plugins uploaded before, which an upload of the same slug replaces. */
  uploaded: readonly { slug: string; name: string; version: string }[]
  /** Every installed plugin, and whether it's on, for the ones a package needs. */
  available: readonly { slug: string; name: string; active: boolean }[]
}

export interface PackageReport {
  manifest: PluginManifest | null
  checks: PluginCheck[]
  /** Whether nothing failed: the package would work here. */
  fits: boolean
  /** Whether it can be installed now: it fits, and this server installs uploads. */
  installable: boolean
  /** Why it can't be installed, when it fits but this server won't install uploads. */
  installNote: string | null
}

/**
 * Everything that can be known about a package without running it: that it's a zip within the limits,
 * its manifest, the plugin API it's built for, where it runs, the modules its code imports, the hooks
 * and plugins it needs, and whether its slug is free. The files come back for installing.
 */
export async function checkPackage(
  bytes: Uint8Array,
  context: PackageContext,
): Promise<{ report: PackageReport; files: Map<string, Uint8Array> | null }> {
  const report = (manifest: PluginManifest | null, checks: PluginCheck[]): PackageReport => {
    const fits = manifest !== null && checks.every((check) => check.status !== 'fail')
    const installNote = !fits
      ? null
      : context.platform === 'workers'
        ? 'Cloudflare Workers can’t load code after it’s deployed. Add the plugin to apps/server/src/plugins.ts and deploy again.'
        : context.installsAllowed
          ? null
          : 'This server doesn’t install uploaded plugins, as they run with full access to the site. Whoever runs it can allow it by setting PLUGIN_UPLOADS=true and restarting, or add the plugin to the site’s code.'
    return {
      manifest,
      checks,
      fits,
      installable: fits && installNote === null,
      installNote,
    }
  }

  if (bytes.length > PLUGIN_PACKAGE_LIMITS.zipBytes) {
    return {
      report: report(null, [
        {
          status: 'fail',
          title: 'Package size',
          detail: `It’s ${(bytes.length / 1024 / 1024).toFixed(1)} MB; packages can be up to ${PLUGIN_PACKAGE_LIMITS.zipBytes / 1024 / 1024} MB.`,
          fix: 'Leave out what the plugin doesn’t need to run, such as its source, tests and node_modules, and bundle its code.',
        },
      ]),
      files: null,
    }
  }
  let files: Map<string, Uint8Array>
  try {
    files = unwrapFolder(await readZip(bytes, PLUGIN_PACKAGE_LIMITS), PLUGIN_MANIFEST)
  } catch (error) {
    if (!(error instanceof ZipError)) throw error
    return {
      report: report(null, [
        {
          status: 'fail',
          title: 'The package',
          detail: error.message,
          fix: 'Upload the plugin as an ordinary .zip, with funa-plugin.json and its bundled server code inside.',
        },
      ]),
      files: null,
    }
  }

  const manifestBytes = files.get(PLUGIN_MANIFEST)
  const { manifest, checks } = readManifest(
    manifestBytes ? new TextDecoder().decode(manifestBytes) : null,
  )
  if (!manifest) return { report: report(null, checks), files }

  checks.push(checkApiVersion(manifest))
  checks.push(checkPlatform(manifest, context.platform))
  checks.push(...checkServerCode(manifest, files, context.platform))
  checks.push(...checkHooks(manifest))
  checks.push(...checkDependencies(manifest, context.available))

  const inCode = context.codePlugins.find((each) => each.slug === manifest.slug)
  const before = context.uploaded.find((each) => each.slug === manifest.slug)
  if (inCode) {
    checks.push({
      status: 'fail',
      title: 'Its slug',
      detail: `“${manifest.slug}” is already ${inCode.name}, installed with the site’s code.`,
      fix: 'Give the uploaded plugin a slug of its own in funa-plugin.json and in its code, or update the one in the code instead.',
    })
  } else if (before) {
    checks.push({
      status: 'warn',
      title: 'Already uploaded',
      detail:
        before.version === manifest.version
          ? `Version ${before.version} of ${before.name} is installed already. Installing replaces it with the same version.`
          : `Installing replaces ${before.name} ${before.version} with ${manifest.version}. Its settings stay.`,
      fix: 'Nothing to change, if that’s what you mean to do.',
    })
  } else {
    checks.push({
      status: 'pass',
      title: 'Its slug',
      detail: `“${manifest.slug}” is free.`,
      fix: null,
    })
  }
  return { report: report(manifest, checks), files }
}
