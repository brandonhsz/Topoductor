// Restored tunnels bypass SSH connect; perform its update check once per server/session in the background.
import type { SshManagedServerUpdateNote, SshTarget } from '#shared/remote-runtime/ssh/ssh-types'
import {
  checkManagedServerUpdate,
  type ManagedServerUpdateDeps
} from '../../../ssh/host-server/managed-server-update-check'
import {
  recheckFencedManagedServer,
  scheduleManagedServerFenceRecheck
} from '../../../ssh/host-server/managed-server-fence-recheck'
import type { TopodManagedServing } from '../topod-managed-serving'
import { trackManagedTopodStart } from '../topod-managed-start-tracking'

export type ManagedTopodRestoreUpdateDeps = ManagedServerUpdateDeps & {
  target: (environmentId: string) => SshTarget | null
  ensureServing: (environmentId: string) => Promise<TopodManagedServing>
  /** False once the host disconnected or another server took its place. */
  stillConnected: (target: SshTarget, environmentId: string) => boolean
  publish: (
    target: SshTarget,
    environmentId: string,
    phase: 'updating' | 'settled',
    note?: SshManagedServerUpdateNote
  ) => void
}

const checked = new Set<string>()

export function updateManagedTopodOnRestore(
  environmentId: string,
  createDeps: () => ManagedTopodRestoreUpdateDeps
): Promise<void> | null {
  if (checked.has(environmentId)) {
    return null
  }
  checked.add(environmentId)
  let deps: ManagedTopodRestoreUpdateDeps
  let target: SshTarget | null
  try {
    deps = createDeps()
    target = deps.target(environmentId)
  } catch (error) {
    console.warn('[ssh] Update check on tunnel restore skipped:', error)
    return null
  }
  if (!target) {
    return null
  }
  return checkManagedServerUpdate(target, environmentId, deps, () =>
    deps.publish(target, environmentId, 'updating')
  ).then(
    ({ note, fenceBusy, interrupted }) => {
      deps.publish(target, environmentId, 'settled', note)
      if (fenceBusy || interrupted) {
        scheduleManagedServerFenceRecheck(target.id, {
          stillCurrent: () => deps.stillConnected(target, environmentId),
          recheck: () => recheckFencedManagedServer(target, environmentId, deps),
          publish: ({ update, serving }) => {
            // The next call reports a server that stopped.
            if (!serving) {
              deps.publish(target, environmentId, 'settled', update)
            }
          }
        })
      }
    },
    (error: unknown) => {
      console.warn('[ssh] Update check on tunnel restore failed:', error)
    }
  )
}

const redeploying = new Map<string, Promise<boolean>>()

/** Coalesce redeploys after peer stops; unlike restore checks, these must remain retryable all session. */
export function redeployStoppedManagedTopod(
  environmentId: string,
  createDeps: () => ManagedTopodRestoreUpdateDeps
): Promise<boolean> {
  let attempt = redeploying.get(environmentId)
  if (!attempt) {
    attempt = runRedeploy(environmentId, createDeps).finally(() =>
      redeploying.delete(environmentId)
    )
    redeploying.set(environmentId, attempt)
    trackManagedTopodStart(environmentId, attempt)
  }
  return attempt
}

async function runRedeploy(
  environmentId: string,
  createDeps: () => ManagedTopodRestoreUpdateDeps
): Promise<boolean> {
  try {
    const deps = createDeps()
    const target = deps.target(environmentId)
    if (!target) {
      return false
    }
    const { note, reason } = await checkManagedServerUpdate(target, environmentId, deps, () =>
      deps.publish(target, environmentId, 'updating')
    )
    deps.publish(target, environmentId, 'settled', note)
    return reason === 'updated'
  } catch (error) {
    console.warn('[ssh] Could not redeploy a stopped managed Topo server:', error)
    return false
  }
}
