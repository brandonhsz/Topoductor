import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  isTopodUncountedTerminalsDeferral,
  TOPOD_UPDATE_LEGACY_CHATS_CODE,
  TOPOD_UPDATE_TERMINALS_RUNNING_CODE
} from '../../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import {
  getTopodSshDeployment,
  type KnownRuntimeEnvironment,
  type TopodSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getManagedTopodFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-topod-ssh-owner'
import type { ServeReadiness } from '../../server/serve-readiness'
import { computeLocalTopodBuildHash } from '../install/topod-local-build-hash'

import type { TopodHostTarget } from '../install/topod-host-transport'
import type { TopodActivationRecord } from '../activation/topod-activation-record'
import {
  admitConfirmedIncumbent,
  admitTopodRecordForIntent,
  type TopodUpdateIntent
} from './updates/topod-managed-update-decision'
import {
  type TopodTerminalCensus,
  UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { probeActiveTopodReadiness } from '../activation/topod-active-readiness'
import { resolveTopodRemoteContext, type TopodRemoteContext } from '../install/topod-remote-context'
import { TOPOD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'

const TOPOD_BIND_HOST = '127.0.0.1'

// Pinned slots must fail on absent markers rather than silently use host Node.
const MANAGED_TOPOD_LEGACY_NODE_PATH = ''

export function requireManagedTopodInfrastructure() {
  const targetStore = requireManagedTopodTargetStore()
  const connectionManager = getSshConnectionManager()
  if (!connectionManager) {
    throw new Error('SSH is unavailable on this client; this host’s Topo server is unverifiable.')
  }
  return { connectionManager, targetStore, claims: targetStore.getTopodRuntimeClaims() }
}

export function requireManagedTopodTargetStore() {
  const targetStore = getSshTargetRegistryStore()
  if (!targetStore) {
    throw new Error('SSH target state is unavailable; this host’s Topo server is unverifiable.')
  }
  return targetStore
}

export const WSL_HOST_SERVER_ACTION_MESSAGE =
  'Topo runs this server in a WSL distro for you. To stop it, remove the WSL host in Topo; to remove the host without contacting its distro, run `topo environment forget --environment <name> --yes`.'

export async function requireManagedTopodEnvironment(
  userDataPath: string,
  selector: string
): Promise<{ environment: KnownRuntimeEnvironment; deployment: TopodSshDeploymentLink }> {
  const environment = await resolveEnvironment(userDataPath, selector)
  const deployment = getTopodSshDeployment(environment)
  // #49180: a WSL host's server is stopped by removing the host, not by these SSH actions.
  if (environment.topodDeployment?.kind === 'wsl') {
    throw new Error(WSL_HOST_SERVER_ACTION_MESSAGE)
  }
  if (!deployment || environment.connectionDependency !== 'ssh-tunnel') {
    throw new Error('This server is not managed through an topod SSH deployment.')
  }
  return { environment, deployment }
}

export async function resolveLinkedTopodContext(
  environment: KnownRuntimeEnvironment,
  deployment: TopodSshDeploymentLink,
  signal?: AbortSignal
): Promise<TopodRemoteContext> {
  const { connectionManager, targetStore } = requireManagedTopodInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedTopodFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('The SSH registration for this host’s Topo server is no longer valid.')
  }
  const connection = await connectionManager.connect(target)
  return resolveTopodRemoteContext(target, connection, signal)
}

export function managedTopodSlot(
  context: TopodRemoteContext<TopodHostTarget>,
  port: number,
  signal?: AbortSignal
) {
  return {
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    nodePath: MANAGED_TOPOD_LEGACY_NODE_PATH,
    userDataDir: context.userDataDir,
    bindHost: TOPOD_BIND_HOST,
    port,
    signal
  }
}

export function managedTopodInstallDir(
  context: TopodRemoteContext<TopodHostTarget>,
  version: string
): string {
  return computeRemoteInstallDir(
    TOPOD_INSTALL_MODEL,
    context.remoteHome,
    version,
    context.host.pathFlavor
  )
}

/** Accept readiness only from the build this client holds. */
export function probeManagedTopodReadiness(
  context: TopodRemoteContext<TopodHostTarget>,
  localTopodDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<ServeReadiness> {
  return probeActiveTopodReadiness(
    {
      conn: context.connection,
      host: context.host,
      remoteInstallDir: managedTopodInstallDir(context, fullVersion),
      signal
    },
    { buildHash: computeLocalTopodBuildHash(localTopodDir), fullVersion }
  )
}

export function managedTopodDeployPolicy(
  context: Pick<TopodRemoteContext<TopodHostTarget>, 'activationRecord'>,
  appVersion: string,
  intent: TopodUpdateIntent,
  /** Update anyway's confirmed incumbent: a build activated since then is refused. */
  confirmed?: { incumbentVersion: string | null }
): {
  census: TopodTerminalCensus
  recountCensus: () => Promise<TopodTerminalCensus>
  releaseIncumbentAdmission: () => Promise<void>
  censusRecord: TopodActivationRecord
  admitRecord: (record: TopodActivationRecord, candidateVersion: string) => string | null
} {
  // Only the active daemon can count sessions; guessing zero risks restarting live terminals.
  const census: TopodTerminalCensus = context.activationRecord.active
    ? UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
    : { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null }
  return {
    census,
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    censusRecord: context.activationRecord,
    // Only the fenced read can reject newer migrated state or rolled-back builds on this unlinked path.
    admitRecord: confirmed
      ? admitConfirmedIncumbent(
          admitTopodRecordForIntent(intent, appVersion),
          confirmed.incumbentVersion
        )
      : admitTopodRecordForIntent(intent, appVersion)
  }
}

// The planner still requires the specific confirmation for each kind of hold.
export function isForceableTopodDeferral(deferral: { code: string; forceable?: true }): boolean {
  return (
    deferral.code === TOPOD_UPDATE_TERMINALS_RUNNING_CODE ||
    deferral.code === TOPOD_UPDATE_LEGACY_CHATS_CODE ||
    (deferral.forceable === true && isTopodUncountedTerminalsDeferral(deferral.code))
  )
}
