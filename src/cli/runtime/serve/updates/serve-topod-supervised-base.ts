import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isValidAppVersion } from '../../../../shared/app-lifecycle/identity/app-version'
import { TOPOD_TEMPLATE_MANIFEST_FILENAME } from '../../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  TOPOD_ACTIVATION_FILENAME,
  TOPOD_ACTIVATION_TRANSACTION_DIRNAME
} from '../../../../main/managed-server/topod-serve-update-runtime'
import { SERVE_RUNTIME_ENV } from '../../../../shared/remote-runtime/serve-supervisor/topod-local-serve-selection'
import {
  TOPOD_REMOTE_DIRNAME,
  parseTopodServerTarballManifest,
  type TopodServerTarballManifest
} from '../../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { resolveForegroundTopoExecutable } from '../../topo-app-executable'
import { resolveLocalServeRuntime } from '../startup/serve-topod-launch'
import { errorMessage } from '../../../../shared/errors/error-message'
import { PACKAGED_APP_ROOT_NAME } from '../supervision/serve-supervisor-relocation'
import type { SupervisedTopodBootBlocked } from './serve-topod-slot-resolution'
import { isFileMissing } from '../../../../shared/errors/errno-code'

/** The build a supervised server falls back to: a server tarball, or the Linux desktop package that started it. */
export type SupervisedTopodBase = {
  kind: 'tarball' | 'package'
  appVersion: string
  runtime: TopodServerTarballManifest['runtime']
  /** The base's own topod; a package unpacks it first, so this runs only when the base must be named or proven. */
  build: () => Promise<{ topodVersion: string; dir: string }>
}

export async function readSupervisedTopodBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedTopodBase | null> {
  // A compiled server's CLI names its own `topod` folder as the app root; an install may have that name too.
  const roots = basename(appRoot) === 'topod' ? [appRoot, dirname(appRoot)] : [appRoot]
  for (const root of roots) {
    try {
      await stat(join(root, 'bin', 'topo-ide'))
      const manifest = parseTopodServerTarballManifest(
        await readFile(join(root, 'VERSION'), 'utf8')
      )
      if (manifest) {
        const build = { topodVersion: manifest.topodVersion, dir: join(root, 'topod') }
        const { appVersion, runtime } = manifest
        return { kind: 'tarball', appVersion, runtime, build: async () => build }
      }
    } catch {
      // Not a server tarball; it may be the desktop package.
    }
  }
  return basename(appRoot) === PACKAGED_APP_ROOT_NAME
    ? readPackageBase(appRoot, userDataPath)
    : null
}

/** Boot selection's read: a package it cannot read blocks and retries, never boots over the record. */
export function readBootBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedTopodBase | SupervisedTopodBootBlocked | null> {
  return readSupervisedTopodBase(appRoot, userDataPath).catch((error: unknown) => ({
    kind: 'blocked',
    code: 'topod_boot_base_unreadable',
    slot: null,
    retry: true,
    diagnostic: `The installed Topo package could not be read, so nothing was started: ${errorMessage(error)}`
  }))
}

/** Throws while the package cannot be read (an install in progress), so a committed slot is never skipped for it. */
async function readPackageBase(
  appRoot: string,
  userDataPath: string
): Promise<SupervisedTopodBase | null> {
  const pkg: unknown = JSON.parse(await readFile(join(appRoot, 'out', 'package.json'), 'utf8'))
  const appVersion = pkg && typeof pkg === 'object' && 'version' in pkg ? pkg.version : null
  if (typeof appVersion !== 'string' || !isValidAppVersion(appVersion)) {
    throw new Error(`the installed Topo package names no valid version (${String(appVersion)}).`)
  }
  const manifest = await readFile(
    join(dirname(appRoot), 'topod-template', TOPOD_TEMPLATE_MANIFEST_FILENAME),
    'utf8'
  ).catch(async (error: unknown) => {
    // Local builds may ship no server, so Electron serves them, unless this profile already took an update.
    if (isFileMissing(error) && !(await hasActivationState(userDataPath))) {
      return null
    }
    throw error
  })
  if (manifest === null) {
    return null
  }
  const template: unknown = JSON.parse(manifest)
  const named = template && typeof template === 'object' && 'runtime' in template
  return {
    kind: 'package',
    appVersion,
    runtime: named && template.runtime === 'standalone-bun' ? 'standalone-bun' : 'node',
    build: async () => {
      // The package's own server, whatever this profile would choose, so recovery never depends on live state.
      const selection = await resolveLocalServeRuntime({
        executable: resolveForegroundTopoExecutable(),
        appRoot,
        userDataPath,
        usesMacUpdateHandoff: false,
        env: { ...process.env, [SERVE_RUNTIME_ENV]: 'topod' }
      })
      if (selection.kind !== 'topod') {
        throw new Error(`the package's server could not be prepared: ${selection.reason}`)
      }
      return { topodVersion: selection.version, dir: dirname(selection.entry || selection.runtime) }
    }
  }
}

/** Unsure is never absent: only a confirmed-missing marker lets the package fall back to Electron. */
async function hasActivationState(userDataPath: string): Promise<boolean> {
  const remote = join(userDataPath, TOPOD_REMOTE_DIRNAME)
  const markers = [TOPOD_ACTIVATION_FILENAME, TOPOD_ACTIVATION_TRANSACTION_DIRNAME]
  const found = await Promise.all(
    markers.map((name) =>
      stat(join(remote, name)).then(
        () => true,
        (error: unknown) => {
          if (isFileMissing(error)) {
            return false
          }
          throw error
        }
      )
    )
  )
  return found.some(Boolean)
}
