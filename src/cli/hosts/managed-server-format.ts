<<<<<<< HEAD
import type { TopodManagedRuntimeStatus } from '../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import { countTopodTerminals } from '../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
=======
import type { OrcadManagedRuntimeStatus } from '../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import { countOrcadTerminals } from '../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab

function count(value: number | null): string {
  return value === null ? 'unverifiable' : String(value)
}

export function formatManagedServerStatus(status: TopodManagedRuntimeStatus): string {
  const lines = [
    `Active version: ${status.activeVersion ?? 'none'}${status.activeAppVersion ? ` (Topo ${status.activeAppVersion})` : ''}`,
    `Previous version: ${status.previousVersion ?? 'none'}${status.rollbackAvailable ? ' (rollback available)' : ''}`,
    `Live terminals: ${count(countTopodTerminals(status.terminals))}`
  ]
  if (status.recovery) {
    lines.push(
<<<<<<< HEAD
      `Interrupted ${status.recovery.operation} of ${status.recovery.version} (${status.recovery.phase}); run \`topo environment recover\`.`
=======
      `Interrupted ${status.recovery.operation} of ${status.recovery.version} (${status.recovery.phase}); run \`${resolveInvokedCliCommand()} environment recover\`.`
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
    )
  }
  if (status.migration) {
    lines.push(`Migration into this server: ${status.migration.phase}`)
  }
  if (status.deferredUpdate) {
    lines.push(
      `Deferred update to ${status.deferredUpdate.candidateVersion}: ${status.deferredUpdate.reason}`
    )
  }
  if (status.availableUpdate) {
    lines.push(
<<<<<<< HEAD
      `Update available: ${status.availableUpdate}; run \`topo environment update --environment ${status.environmentId}\`.`
=======
      `Update available: ${status.availableUpdate}; run \`${resolveInvokedCliCommand()} environment update --environment ${status.environmentId}\`.`
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
    )
  }
  return lines.join('\n')
}
