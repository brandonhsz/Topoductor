import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationDispatchResult } from '../../../shared/automations/history/automation-run'
import type { Repo } from '../../../shared/repository/repo-types'
import { checkCreatedWorktreeSetupTrust } from '../../workspace-hooks/created-worktree-setup-trust'
<<<<<<< HEAD
import { loadHooks } from '../../workspace-hooks/hooks'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
=======
import { loadHooksAsync } from '../../workspace-hooks/hooks'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab

/**
 * Report on the run when its new workspace's setup was skipped because the branch's setup differs
 * from what was approved for the automation; nobody is there to see a prompt.
 */
export async function automationRunSetupSkip(
  runtime: Pick<TopoRuntimeService, 'showManagedWorktree'>,
  automation: Pick<Automation, 'workspaceMode' | 'setupDecision' | 'setupTrustHash'>,
  repo: Repo,
  workspaceId: string
): Promise<Pick<AutomationDispatchResult, 'setupSkippedReason' | 'setupSkippedContent'>> {
  if (automation.workspaceMode !== 'new_per_run' || !automation.setupTrustHash) {
    return {}
  }
  try {
    const worktree = await runtime.showManagedWorktree(`id:${workspaceId}`)
    const mismatch = checkCreatedWorktreeSetupTrust(
      repo,
      await loadHooksAsync(worktree.path),
      automation.setupDecision,
      { approvedSetupHash: automation.setupTrustHash }
    )
    return mismatch ? { setupSkippedReason: 'setup-changed', setupSkippedContent: mismatch } : {}
  } catch {
    // Reporting only; the run itself already started.
    return {}
  }
}
