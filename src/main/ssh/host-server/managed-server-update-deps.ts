import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import type { ManagedServerUpdateDeps } from './managed-server-update-check'
import { followLinuxServerSelection } from '../../managed-server/lifecycle/topod-bun-after-connect'
import {
  requireManagedTopodEnvironment,
  requireManagedTopodTargetStore,
  resolveLinkedTopodContext
} from '../../managed-server/lifecycle/topod-managed-runtime-context'
import {
  topodUpdateFailedThisLaunch,
  recordTopodUpdateFailedThisLaunch
} from '../../managed-server/lifecycle/updates/topod-managed-update-failure-memory'

export function managedServerUpdateDeps(userDataPath: string): ManagedServerUpdateDeps {
  const registry = requireManagedTopodTargetStore()
  const appVersion = getAppEnvironment().getVersion()
  return {
    // Only managed topod hosts update; keep the deploy/install stack out of eager main.
    autoUpdate: async (environmentId, options) => {
      const { autoUpdateManagedTopodEnvironment } =
        await import('../../managed-server/lifecycle/updates/topod-managed-auto-update')
      const outcome = await autoUpdateManagedTopodEnvironment(userDataPath, {
        environmentId,
        appVersion,
        ...options
      })
      await followLinuxServerSelection({
        environmentId,
        withContext: async (run) => {
          const { environment, deployment } = await requireManagedTopodEnvironment(
            userDataPath,
            environmentId
          )
          await run(await resolveLinkedTopodContext(environment, deployment))
        }
      })
      return outcome
    },
    finishInterruptedUpdate: async (environmentId) => {
      const { finishAnsweringManagedTopodUpdate } =
        await import('../../managed-server/lifecycle/updates/topod-managed-update-finish')
      await finishAnsweringManagedTopodUpdate(userDataPath, environmentId)
    },
    // Re-read the store: caller snapshots may predate an overlapping check's failure.
    recordedUpdateFailure: (target) => {
      const failure = (registry.getTarget(target.id) ?? target).managedServerUpdateFailure
      return failure?.appVersion === appVersion ? failure.reason : null
    },
    // Only attempted failures suppress retry; keep launch-only state out of peer-published SshTarget.
    failedThisLaunch: (target) => topodUpdateFailedThisLaunch({ kind: 'ssh', id: target.id }),
    recordUpdateFailure: (target, reason) => {
      recordTopodUpdateFailedThisLaunch(
        { kind: 'ssh', id: target.id },
        { code: 'topod_update_failed', reason }
      )
      registry.updateTarget(target.id, { managedServerUpdateFailure: { reason, appVersion } })
    },
    clearUpdateFailure: (target) => {
      registry.updateTarget(target.id, { managedServerUpdateFailure: undefined })
    }
  }
}
