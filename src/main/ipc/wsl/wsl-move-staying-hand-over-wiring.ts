import { app } from 'electron'
import {
  readHostWorktreeListing,
  setWslHostWorktreeListingListener
} from '../../host-repo-catalog-snapshot/wsl-host-worktree-listing-observer'
import type { Store } from '../../persistence/loading-store/store'
import { followStayingWorkspaces } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-staying-follow-up'
import { handOverStayingWorkspaces } from '../../persistence/moving-wsl-projects/desktop-state/wsl-move-staying-hand-over'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { getWslHostService } from '../../wsl/host-lifecycle/wsl-host-service-instance'
import { callRuntimeEnvironment } from '../runtime-environments/requests/runtime-environment-transport-routing'

const HOST_CALL_TIMEOUT_MS = 15_000

let stopFollowing: (() => void) | null = null

export function registerWslMoveStayingHandOver(store: Store, runtime: TopoRuntimeService): void {
  const userDataPath = app.getPath('userData')
  const callHost = (environmentId: string, method: string, params: unknown) =>
    callRuntimeEnvironment(
      userDataPath,
      environmentId,
      method,
      params,
      HOST_CALL_TIMEOUT_MS,
      undefined,
      undefined,
      { background: true, preparation: { wslStart: 'never', background: true } }
    )
  const ports = {
    userDataPath,
    profile: store,
    setHostName: async (environmentId: string, worktreeId: string, displayName: string) => {
      const response = await callHost(environmentId, 'worktree.set', {
        worktree: `id:${worktreeId}`,
        displayName
      })
      if (!response.ok) {
        throw new Error(response.error.message)
      }
    }
  }
  stopFollowing?.()
  const following = followStayingWorkspaces({
    handOver: (listing) =>
      handOverStayingWorkspaces(
        { ...ports, overlay: runtime.remoteServerLayouts.partitions.overlay },
        listing
      ),
    askHost: async (environmentId, repoId) =>
      // Nobody asked for this look, so it must not connect the host.
      (await getWslHostService()?.isConnected(environmentId))
        ? readHostWorktreeListing(
            environmentId,
            await callHost(environmentId, 'worktree.detectedList', { repo: repoId })
          )
        : null
  })
  stopFollowing = following.stop
  setWslHostWorktreeListingListener((listing) => void following.onListing(listing))
}
