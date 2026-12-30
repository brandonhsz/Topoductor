import type { TopodManagedRuntimeStatus } from '../../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import { runTargetLifecycle } from '../../ssh/targets/ssh-target-lifecycle-queue'
import type { TopodActivationTransaction } from '../activation/topod-activation-transaction'
import { readTopodActivationTransaction } from '../activation/topod-activation-transaction-store'
import {
  requireManagedTopodEnvironment,
  resolveLinkedTopodContext
} from './topod-managed-runtime-context'
import { currentManagedTopodUpdateDeferral } from './updates/topod-managed-update-deferrals'
import { findIncompleteManagedTopodMigration } from './topod-managed-migration-status'
import { collectManagedTerminalCensus } from './topod-terminal-census-client'
import { UNVERIFIABLE_TOPOD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { bundledManagedTopodVersion } from './updates/topod-managed-auto-update'
import { installedFormOfTopod } from './topod-bun-deploy'
import { availableManagedTopodUpdate } from './updates/topod-managed-update-decision'

/** Read host records without repairing them. */
export async function getManagedTopodRuntimeStatus(
  userDataPath: string,
  selector: string,
  signal?: AbortSignal,
  options: { terminalCensus?: boolean } = {}
): Promise<TopodManagedRuntimeStatus> {
  const { environment, deployment } = await requireManagedTopodEnvironment(userDataPath, selector)
  const { status, record, context } = await runTargetLifecycle(deployment.sshTargetId, async () => {
    const context = await resolveLinkedTopodContext(environment, deployment, signal)
    const record = context.activationRecord
    const transaction = await readTopodActivationTransaction({
      conn: context.connection,
      host: context.host,
      remoteHome: context.remoteHome,
      signal
    })
    const status: TopodManagedRuntimeStatus = {
      environmentId: environment.id,
      sshTargetId: context.target.id,
      activeVersion: record.active,
      activeAppVersion: record.active ? (record.activeAppVersion ?? null) : null,
      previousVersion: record.previous,
      activatedAt: record.activatedAt,
      rollbackAvailable: Boolean(record.previous && record.snapshot),
      recovery: transaction ? managedRecoveryStatus(transaction) : null,
      terminals:
        options.terminalCensus === false
          ? UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
          : await collectManagedTerminalCensus(userDataPath, environment, record),
      migration: migrationStatus(userDataPath, environment.id),
      deferredUpdate: currentManagedTopodUpdateDeferral(environment.id, record)
    }
    return { status, record, context }
  })
  // Outside the host queue: hashing the local template must not hold up host actions.
  // A local template fault hides only the offer, never the host's status.
  const candidateVersion = await bundledManagedTopodVersion(context.serverTarget)
    .then((bundled) => installedFormOfTopod(context, record, bundled))
    .catch(() => null)
  return {
    ...status,
    availableUpdate: availableManagedTopodUpdate({
      record,
      candidateVersion,
      appVersion: getAppEnvironment().getVersion(),
      deferredCandidateVersion: status.deferredUpdate?.candidateVersion ?? null
    })
  }
}

function managedRecoveryStatus(
  transaction: TopodActivationTransaction
): NonNullable<TopodManagedRuntimeStatus['recovery']> {
  switch (transaction.operation) {
    case 'activate':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.candidateVersion,
        startedAt: transaction.startedAt
      }
    case 'rollback':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.targetVersion,
        startedAt: transaction.startedAt
      }
    case 'decommission':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.activeVersion,
        startedAt: transaction.startedAt
      }
  }
}

function migrationStatus(
  userDataPath: string,
  environmentId: string
): TopodManagedRuntimeStatus['migration'] {
  const migration = findIncompleteManagedTopodMigration(userDataPath, environmentId)
  return migration
    ? { migrationId: migration.migrationId, phase: migration.phase, startedAt: migration.startedAt }
    : null
}
