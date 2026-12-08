import { setAgentWorkingDirectoryObserver } from '../agent-hooks/tool-events/agent-working-directory-observer'
import { createExternalWorktreeLineageAdopter } from '../workspaces/lineage/external-worktree-lineage-adoption'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { mainProcessState as state } from './main-process-state'

/** Agents working in another project's discovered worktree nest it under their own workspace. */
export function installExternalWorktreeLineageAdoption(runtime: TopoRuntimeService): () => void {
  const adopter = createExternalWorktreeLineageAdopter({
    getStore: () => state.store ?? null,
    listDetected: (repo) => runtime.listDetectedWorktreesForRepo(repo),
    onAdopted: (repoIds) => {
      runtime.invalidateResolvedWorktreeCache()
      for (const repoId of repoIds) {
        runtime.invalidateWorktreeScanCacheForRepo(repoId)
        runtime.notifyWorktreesChanged(repoId)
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
