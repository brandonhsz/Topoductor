import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { getBundledLauncherPath } from '../cli/packaged-assets/bundled-cli-launcher-path'

/** The native `topo.exe` this host runs: a server's own copy, the packaged one, or the repo build. */
export async function windowsCliLauncherPath(): Promise<string | null> {
  if (!hasAppEnvironment()) {
    return null
  }
  const environment = getAppEnvironment()
  const launcher =
    environment.getCliLauncherPath?.() ??
    (environment.isPackaged()
      ? process.resourcesPath && getBundledLauncherPath('win32', process.resourcesPath)
      : join(environment.getAppPath(), 'native', 'windows-cli-launcher', '.build', 'topo.exe'))
  if (!launcher) {
    return null
  }
  return access(launcher, constants.F_OK).then(
    () => launcher,
    () => null
  )
}
