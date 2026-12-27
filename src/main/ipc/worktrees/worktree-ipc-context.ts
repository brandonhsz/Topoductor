import type { BroadcastableWindow } from '../../host/full-window-broadcast-port'
import type { Store } from '../../persistence/loading-store/store'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { RuntimeWorktreeLifecycleEvent } from '../../runtime/workspaces/lifecycle/worktree-lifecycle-event'
import type { SenderScopedRequestCancellations } from '../renderer-requests/sender-scoped-request-cancellation'
import type { WorktreeRemovalInFlight } from '../../workspaces/removal/execution/worktree-removal-coordinator'

export type WorktreeIpcContext = {
  mainWindow: BroadcastableWindow | null
  store: Store
  runtime: TopoRuntimeService
  options?: {
    onWorktreeLifecycle?: (event: RuntimeWorktreeLifecycleEvent) => void
  }
  detectedWorktreeCancellations: SenderScopedRequestCancellations
  worktreeRemovalsInFlight: Map<string, WorktreeRemovalInFlight>
}
