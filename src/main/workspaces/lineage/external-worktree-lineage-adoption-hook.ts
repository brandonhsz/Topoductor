import { setAgentWorkingDirectoryObserver } from '../../agent-hooks/tool-events/agent-working-directory-observer'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { Store } from '../../persistence/loading-store/store'
import { createExternalWorktreeLineageAdopter } from './external-worktree-lineage-adoption'

/** Agents working in another project's discovered worktree nest it under their own workspace. */
export function installExternalWorktreeLineageAdoption(
  runtime: TopoRuntimeService,
  getStore: () => Store | null
): () => void {
  const adopter = createExternalWorktreeLineageAdopter({
    getStore,
    listDetected: (repo) => runtime.parts.catalog.listDetectedWorktreesForResolvedRepo(repo),
    onAdopted: (repoIds) => {
      runtime.parts.catalog.invalidateResolvedWorktreeCache()
      for (const repoId of repoIds) {
        runtime.parts.catalog.invalidateWorktreeScanCacheForRepo(repoId)
        runtime.parts.events.workspaceChanges.notifyWorktreesChanged(repoId)
      }
    }
  })
  setAgentWorkingDirectoryObserver((observation) => {
    adopter.observe(observation).catch((error: unknown) => {
      console.warn('[lineage] external worktree adoption failed:', error)
    })
  })
  return () => setAgentWorkingDirectoryObserver(null)
}
