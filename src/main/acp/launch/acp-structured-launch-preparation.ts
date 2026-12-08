// Startup never installs a managed runtime; missing installations must fail before spawn.

import '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import {
  AgentSessionPreSpawnError,
  launchPreparationFailure
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AntigravityChatAuthConfig } from '../../../shared/antigravity-chat-auth-config'
import type { AcpStructuredLaunch } from './acp-structured-launch-resolution'
import type { AcpStructuredSessionAdapterDeps } from '../session/acp-structured-session-adapter-deps'
import type { AcpLaunchSpec, AcpPreparedAccount } from './acp-launch-contract'

export function prepareAcpStructuredLaunch(
  deps: Pick<AcpStructuredSessionAdapterDeps, 'resolveLaunch'>,
  acquire: Pick<StructuredAgentSessionAcquireInput, 'identity' | 'spawnToken' | 'permissionMode'>,
  closedBeforeSpawn: () => void
): Promise<AcpStructuredLaunch> {
  const resolveLaunch = () =>
    deps.resolveLaunch({
      identity: acquire.identity,
      spawnToken: acquire.spawnToken,
      ...(acquire.permissionMode ? { permissionMode: acquire.permissionMode } : {})
    })
  return prepareAcpLaunch(resolveLaunch, closedBeforeSpawn)
}

/** Prepares the backend the launch resolved to, which the chat's account home pins. */
export async function prepareAcpLaunch<
  Launch extends {
    command: string
    env: Record<string, string>
    envToDelete?: readonly string[]
    spec: AcpLaunchSpec
    antigravityChatAuth?: AntigravityChatAuthConfig
    preparedAccount?: AcpPreparedAccount
  }
>(resolve: () => Promise<Launch>, closedBeforeSpawn: () => void): Promise<Launch> {
  const preparationFailure = preparationFailureFor(closedBeforeSpawn)
  const launch = await resolve().catch(preparationFailure)
  const { spec } = launch
  closedBeforeSpawn()
  // Only a missed lookup returns the bare command; explicit Command settings resolve or fail.
  if (spec.managedRuntime && launch.command === spec.command) {
    throw new AgentSessionPreSpawnError(
      new Error(`${spec.managedRuntime.label} is not installed on this host`),
      { reason: 'runtimeNotInstalled' }
    )
  }
  const { prepare } = spec.account
  if (prepare) {
    const preparedAccount = await prepare(
      launch.env,
      launch.antigravityChatAuth,
      closedBeforeSpawn,
      'chat',
      launch.envToDelete
    ).catch(preparationFailure)
    closedBeforeSpawn()
    return preparedAccount ? { ...launch, preparedAccount } : launch
  }
  return launch
}

function preparationFailureFor(closedBeforeSpawn: () => void) {
  return (error: unknown): never => {
    closedBeforeSpawn()
    throw launchPreparationFailure(error)
  }
}

/** Right before the spawn, with nothing awaited after it: a login prepared for a selection that
 *  was replaced meanwhile is prepared once more, so the chat starts on the new one. */
export async function currentAcpLaunchAccount<
  Launch extends Pick<
    AcpStructuredLaunch,
    'spec' | 'env' | 'antigravityChatAuth' | 'preparedAccount'
  > & { envToDelete?: readonly string[] }
>(launch: Launch, closedBeforeSpawn: () => void): Promise<Launch> {
  const prepared = launch.preparedAccount
  const current = launch.spec.launchAccount?.current()
  const { prepare } = launch.spec.account
  if (!prepared || 'foreign' in prepared || !prepare) {
    return launch
  }
  const alreadyCurrent =
    current == null ||
    (current === prepared.target &&
      (prepared.key === current || launch.spec.launchAccount?.target?.() !== current))
  if (alreadyCurrent) {
    return launch
  }
  const again = await prepare(
    launch.env,
    launch.antigravityChatAuth,
    closedBeforeSpawn,
    'chat',
    launch.envToDelete
  ).catch(preparationFailureFor(closedBeforeSpawn))
  closedBeforeSpawn()
  return again ? { ...launch, preparedAccount: again } : launch
}
