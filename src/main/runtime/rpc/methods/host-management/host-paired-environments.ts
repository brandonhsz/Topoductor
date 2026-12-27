import { getAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import {
  isListedRemoteServer,
  type KnownRuntimeEnvironment
} from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  HOST_PAIRED_ENVIRONMENTS_METHOD,
  type HostPairedEnvironmentsResult
} from '../../../../../shared/remote-runtime/host-catalog/paired-environments-contract'
import { listEnvironments } from '../../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { publicRuntimeEnvironmentWithHostKey } from '../../../../ipc/runtime-environments/catalog/runtime-environment-host-key'
import { defineMethod } from '../../core'

/** Names and identities only; endpoints and credentials never leave this host. */
export function describePairedEnvironments(
  environments: readonly KnownRuntimeEnvironment[]
): HostPairedEnvironmentsResult {
  return {
    environments: environments.filter(isListedRemoteServer).map((environment) => {
      const { hostKeyFingerprint } = publicRuntimeEnvironmentWithHostKey(environment)
      return {
        id: environment.id,
        name: environment.name,
        runtimeId: environment.runtimeId,
        ...(hostKeyFingerprint ? { hostKeyFingerprint } : {})
      }
    })
  }
}

export const HOST_PAIRED_ENVIRONMENT_METHODS = [
  defineMethod({
    name: HOST_PAIRED_ENVIRONMENTS_METHOD,
    // Paired desktops already learn peer desktop names; this adds the servers this host dials.
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async () =>
      describePairedEnvironments(await listEnvironments(getAppEnvironment().getPath('userData')))
  })
]
