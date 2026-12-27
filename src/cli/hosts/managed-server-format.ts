import type { TopodManagedRuntimeStatus } from '../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import { countTopodTerminals } from '../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'
import { environmentFlag } from './remote-server-selection'

function count(value: number | null): string {
  return value === null ? 'unverifiable' : String(value)
}

export function formatManagedServerStatus(status: TopodManagedRuntimeStatus): string {
  const lines = [
    `Active version: ${status.activeVersion ?? 'none'}${status.activeAppVersion ? ` (Topo ${status.activeAppVersion})` : ''}`,
    `Previous version: ${status.previousVersion ?? 'none'}${status.rollbackAvailable ? ' (rollback available)' : ''}`,
    `Live terminals: ${count(countTopodTerminals(status.terminals))}`
  ]
  const environment = environmentFlag(status.environmentId)
  if (status.recovery) {
    lines.push(
      `Interrupted ${status.recovery.operation} of ${status.recovery.version} (${status.recovery.phase}); run \`${resolveInvokedCliCommand()} environment recover ${environment}\`.`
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
      `Update available: ${status.availableUpdate}; run \`${resolveInvokedCliCommand()} environment update ${environment}\`.`
    )
  }
  return lines.join('\n')
}
