import { expect, it, vi } from 'vitest'
import { listRemoteTopodFolderCatalog } from '../../managed-server/migration/linking/topod-server-folder-workspaces'
import { listRemoteTopodRepositories } from '../../managed-server/migration/linking/topod-server-repositories'
import { topodMigrationDestinationFor } from '../../managed-server/lifecycle/topod-runtime-conversion-wiring'
import { connectWslMoveHost } from './wsl-move-host-wiring'

const saved = {
  id: 'wsl:Ubuntu',
  name: 'Ubuntu',
  runtimeId: 'stopped-server',
  topodDeployment: {}
}

vi.mock('../../wsl/host-lifecycle/wsl-host-service-instance', () => ({
  getWslHostService: () => ({
    recordForEnvironment: async () => ({}),
    getStatuses: () => [],
    connect: async () => {}
  })
}))
vi.mock('../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  resolveEnvironment: async () => saved
}))
vi.mock('../../../shared/remote-runtime/host-store/runtime-environment-wsl-host-store', () => ({
  findWslHostDeployment: async () => null
}))
vi.mock('../../../shared/remote-runtime/host-catalog/runtime-environments', async (original) => ({
  ...(await original<object>()),
  getPreferredPairingOffer: () => ({})
}))
vi.mock('../../../shared/remote-runtime/pairing/pairing', () => ({
  encodePairingOffer: () => 'code'
}))
vi.mock('../../runtime/environments/status/runtime-environment-status-probe', () => ({
  getRuntimeEnvironmentStatus: async () => ({
    ok: true,
    result: { runtimeId: 'started-server', capabilities: [] }
  })
}))
vi.mock('../../browser/hub/browser-hub-loader', () => ({
  loadBrowserHub: async () => ({ activeBrowserRoutePartitionTopoProfileId: () => null })
}))
vi.mock('../../managed-server/lifecycle/topod-runtime-conversion-wiring', () => ({
  topodMigrationDestinationFor: vi.fn()
}))
vi.mock('../../managed-server/migration/linking/topod-server-repositories', () => ({
  listRemoteTopodRepositories: vi.fn(async () => [])
}))
vi.mock('../../managed-server/migration/linking/topod-server-folder-workspaces', () => ({
  listRemoteTopodFolderCatalog: vi.fn(async () => ({ folderWorkspaces: [] }))
}))

it('expects the server that answered, not the one the host ran before this connect', async () => {
  const host = await connectWslMoveHost('/data', 'Ubuntu', 'user')
  if (!host || host === 'no-answer') {
    throw new Error('expected a host')
  }
  await host.readHolding()

  const answered = { expectedRuntimeId: 'started-server' }
  expect(listRemoteTopodRepositories).toHaveBeenCalledWith('code', answered)
  expect(listRemoteTopodFolderCatalog).toHaveBeenCalledWith('code', answered)
  expect(topodMigrationDestinationFor).toHaveBeenCalledWith(
    expect.objectContaining({ runtimeId: 'started-server' })
  )
})
