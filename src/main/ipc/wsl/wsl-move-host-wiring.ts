/** The move driver's connected WSL host: the distro's server, reached through its paired runtime. */
import { encodePairingOffer } from '#shared/remote-runtime/pairing/pairing'
import { getPreferredPairingOffer } from '#shared/remote-runtime/host-catalog/runtime-environments'
import { resolveEnvironment } from '#shared/remote-runtime/host-store/runtime-environment-store'
import { findWslHostDeployment } from '#shared/remote-runtime/host-store/runtime-environment-wsl-host-store'
import { topodMigrationDestinationFor } from '../../managed-server/lifecycle/topod-runtime-conversion-wiring'
import { ensureWslMoveDestinationBrowserLogins } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-browser-cookie-copy'
import type { WslMoveBrowserCookieCopyDependencies } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-browser-cookie-copy'
import type { WslMoveHost } from '../../persistence/moving-wsl-projects/execution/wsl-move-driver-ports'
import { commitRemoteTopodMigrationCatalog } from '../../managed-server/migration/catalog/topod-migration-catalog-client'
import { listRemoteTopodRepositories } from '../../managed-server/migration/linking/topod-server-repositories'
import { stageRemoteTopodMigrationBlobChunk } from '../../managed-server/migration/transfers/topod-migration-chunk-client'
import { listRemoteTopodFolderCatalog } from '../../managed-server/migration/linking/topod-server-folder-workspaces'
import { getWslHostService } from '../../wsl/host-lifecycle/wsl-host-service-instance'
import { defaultWslTopodEnvironmentId } from '../../wsl/topod/wsl-topod-deploy'
import { getRuntimeEnvironmentStatus } from '../../runtime/environments/status/runtime-environment-status-probe'
import {
  connectWslMoveHostService,
  wslMoveHostServerState,
  type WslMoveHostConnectMode
} from './wsl-move-host-connect'
import { wslMoveHostHolding } from './wsl-move-host-holding'

export async function connectWslMoveHost(
  userDataPath: string,
  distro: string,
  mode: WslMoveHostConnectMode,
  browser: Pick<WslMoveBrowserCookieCopyDependencies, 'topoProfileId' | 'resolveHostStorage'>
): Promise<WslMoveHost | 'no-answer' | null> {
  const service = getWslHostService()
  const environmentId = defaultWslTopodEnvironmentId(distro)
  if (!service || !(await connectWslMoveHostService(service, userDataPath, distro, mode))) {
    return null
  }
  const { environment: saved, notCarried } = await ensureWslMoveDestinationBrowserLogins({
    resolveEnvironment: async () => await resolveEnvironment(userDataPath, environmentId),
    resaveConnection: () => service.resaveConnection(environmentId),
    topoProfileId: browser.topoProfileId,
    resolveHostStorage: browser.resolveHostStorage
  })
  const status = await getRuntimeEnvironmentStatus(userDataPath, environmentId)
  if (!status.ok) {
    return 'no-answer'
  }
  // A connect can start a new server; the saved id is still the last one's until this answer is stored.
  const environment = { ...saved, runtimeId: status.result.runtimeId }
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = { expectedRuntimeId: environment.runtimeId }
  const distroGuid =
    (await findWslHostDeployment(userDataPath, environmentId))?.distroId ?? undefined
  return {
    environmentId,
    name: environment.name,
    ...(distroGuid ? { distroGuid } : {}),
    capabilities: status.result.capabilities ?? [],
    ...wslMoveHostServerState(service, environmentId),
    ...(notCarried ? { browserLoginsNotCarried: notCarried } : {}),
    catalog: topodMigrationDestinationFor(environment),
    commitWithBlobs: (manifest, expectedBlobs) =>
      commitRemoteTopodMigrationCatalog(pairingCode, manifest, { ...options, expectedBlobs }),
    blobs: {
      stageChunk: (request) => stageRemoteTopodMigrationBlobChunk(pairingCode, request, options)
    },
    readHolding: async () => {
      const [repositories, folders] = await Promise.all([
        listRemoteTopodRepositories(pairingCode, options),
        listRemoteTopodFolderCatalog(pairingCode, options)
      ])
      return wslMoveHostHolding(repositories, folders.folderWorkspaces)
    }
  }
}
