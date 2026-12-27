import type { TopodMigrationManifest } from '../../../../../shared/topod-migration/topod-migration-manifest'
import type { PersistedState } from '../../../../../shared/topo-profiles/persisted-state-types'
import { subtractTopodSourceWorktreeMetadata } from '../worktrees/topod-source-worktree-metadata'
import { subtractTopodMigrationSourceAutomationState } from '../automations/topod-source-automation-subtraction'
import { subtractTopodMigrationSourceWorkspaceSession } from '../sessions/topod-source-workspace-session-subtraction'
import { subtractTopodMigrationClientState } from '../clients/topod-source-client-subtraction'
import type { WorkspaceLineage } from '../../../../../shared/worktree/lineage-types'

/** Mutate a delta-view copy only. */
export function subtractTopodMigrationSourceDormantState(
  state: PersistedState,
  manifest: TopodMigrationManifest
): void {
  // Include state a downgraded build added even when the manifest had none.
  subtractTopodSourceWorktreeMetadata(state, manifest)
  subtractTopodMigrationSourceAutomationState(state, manifest)
  const dormant = manifest.payload.dormantState
  if (!dormant) {
    return
  }
  dormant.worktreeLineage.forEach((entry) => delete state.worktreeLineageById[entry.sourceKey])
  const workspaceLineage: Record<string, WorkspaceLineage> = state.workspaceLineageByChildKey
  dormant.workspaceLineage.forEach((entry) => delete workspaceLineage[entry.sourceKey])
  for (const preset of dormant.sparsePresets) {
    const remaining = (state.sparsePresetsByRepo[preset.repoId] ?? []).filter(
      (entry) => entry.id !== preset.id
    )
    if (remaining.length > 0) {
      state.sparsePresetsByRepo[preset.repoId] = remaining
    } else {
      delete state.sparsePresetsByRepo[preset.repoId]
    }
  }
  for (const entry of dormant.retiredWorktreeNames) {
    delete state.retiredWorktreeNamesByRepo?.[entry.repoId]
  }
  subtractTopodMigrationSourceWorkspaceSession(state, manifest)
  subtractTopodMigrationClientState(state, manifest)
  // Retain snapshot files: the prior durable profile and rollback evidence can still reference them.
}
