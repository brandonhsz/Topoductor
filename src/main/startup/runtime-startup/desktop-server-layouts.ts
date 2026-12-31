import { forgetServersExcept } from '../../runtime/workspace-layout/remote-server-removed-servers'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import type { Store } from '../../persistence/loading-store/store'
import { createRemoteServerLayoutTransport } from '../../runtime/environments/workspace-layout/remote-server-layout-transport'
import { installTopodMigrationSettledServerDrafts } from '../../persistence/migrating-topod-catalog/retained-source/topod-migration-source-retention'
import { readStayingHandOver } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-staying-hand-over'
import { readKeptWslMoveUnsavedEdits } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-unsaved-edits'
import { isWslMoveWindowWriteHeld } from '../../persistence/moving-wsl-projects/quiescence/wsl-move-window-write-hold'
import {
  setAfterRuntimeEnvironmentRemoval,
  setForgetRemovedRuntimeEnvironments,
  setBeforeRuntimeEnvironmentRemoval
} from '../../runtime/environments/catalog/runtime-environment-removal-hooks'

export function installDesktopServerLayouts(
  runtime: TopoRuntimeService,
  store: Store,
  userDataPath: string,
  registerCleanup: (cleanup: () => void) => void,
  getLiveWindowKeys: () => readonly string[],
  onFreezeChanged: (environmentId: string, frozen: boolean) => void
): void {
  const { remoteServerLayouts } = runtime.parts.layout
  remoteServerLayouts.partitions.initialize(getProfileUserDataPath(), {
    getLiveWindowKeys,
    readStoredSession: (hostId) => store.getWorkspaceSession(hostId),
    listSavedSessionHostIds: () => store.getWorkspaceSessionHostIds(),
    flushStoredSessions: () =>
      store.flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true }),
    onHandBackToStore: (hostId, session) => {
      store.parts.sessions.handBackDowngradedRuntimeSession(hostId, session)
    },
    readMovedDrafts: (id) => {
      const staying = readStayingHandOver(userDataPath, id)
      return staying ? staying.release : readKeptWslMoveUnsavedEdits(store, userDataPath, id)
    },
    isMoveReloadPending: isWslMoveWindowWriteHeld,
    onFreezeChanged
  })
  installTopodMigrationSettledServerDrafts(remoteServerLayouts.partitions.overlay)
  registerCleanup(() => installTopodMigrationSettledServerDrafts(null))
  const detachRemoteLayouts = remoteServerLayouts.attachTransport(
    createRemoteServerLayoutTransport(() => userDataPath)
  )
  registerCleanup(() => {
    detachRemoteLayouts()
    remoteServerLayouts.dispose()
  })

  const pairedServerAskRemoval = () =>
    import('../../runtime/orchestration/federation/paired-server-asks/paired-server-ask-removal')
  // Best effort while the credential still exists: what is owed goes back and the server hears it.
  setBeforeRuntimeEnvironmentRemoval(async (environmentId) =>
    (await pairedServerAskRemoval()).settlePairedServerAsksOnRemoval(runtime, environmentId)
  )
  setForgetRemovedRuntimeEnvironments((isKept) => forgetServersExcept(remoteServerLayouts, isKept))
  setAfterRuntimeEnvironmentRemoval(async (environmentId) => {
    remoteServerLayouts.forgetEnvironment(environmentId, { removeLastSeen: true })
    ;(await pairedServerAskRemoval()).settleRemovedPairedServerAsks(runtime, environmentId)
  })
}
