import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'

export function resolveProviderExecPath(platform: NodeJS.Platform = process.platform): string {
  const app = getAppEnvironment()
  if (!app.isPackaged()) {
    return join(
      app.getAppPath(),
      'native/provider-exec/.build',
      `${platform}-${process.arch}`,
      'topo-provider-exec'
    )
  }
  if (process.resourcesPath) {
    return platform === 'darwin'
<<<<<<< HEAD
      ? join(process.resourcesPath, '..', 'MacOS', 'topo-provider-exec')
      : join(process.resourcesPath, 'bin', 'topo-provider-exec')
=======
      ? join(process.resourcesPath, '..', 'MacOS', 'orca-provider-exec')
      : packagedLinuxProviderExecPath()
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
  }
  return join(app.getAppPath(), 'bin', 'topo-provider-exec')
}

/** Needs no AppEnvironment, so it also works during preflight in a packaged Linux build. */
export function packagedLinuxProviderExecPath(): string {
  return join(process.resourcesPath, 'bin', 'orca-provider-exec')
}
