// What a chat's or probe's launch runs, and what resolving it reads.
import type {
  StructuredAgentCommand,
  StructuredAgentCommandSettings,
  StructuredAgentResolutionOperation
} from '../../native-chat/structured-agent-command-resolution'
import type { AntigravityChatAuthConfig } from '../../../shared/antigravity-chat-auth-config'
import type { GlobalSettings } from '../../../shared/global-settings-types'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { AcpLaunchSpec } from './acp-launch-contract'
import type { AcpStructuredLaunchPartDeps } from './acp-structured-launch-resolution'

export type AcpLaunchSettings = StructuredAgentCommandSettings &
  Partial<Pick<GlobalSettings, 'antigravityChatAuth'>>

export type AcpLaunchInvocationDeps = {
  operation?: StructuredAgentResolutionOperation
  /** Reread per acquisition. */
  resolveEnvironment: () => Promise<Record<string, string>>
  resolveLaunchEnv?: (agent: string) => Record<string, string>
  /** Reread per acquisition; absent uses the stock command. */
  resolveCommandSettings?: () => AcpLaunchSettings
  /** Optional environment refresh after a missing-program lookup. */
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  /** Resolves relative PATH entries against the launch directory. */
  resolveWorkingDirectory?: () => Promise<string> | string
} & Pick<
  AcpStructuredLaunchPartDeps,
  'resolveCommand' | 'homePath' | 'inheritedEnv' | 'dataDirectory'
>

/** What a launch runs, and the spec of the backend the account home pins. */
export type AcpLaunchInvocation = StructuredAgentCommand & {
  /** The managed release's version, when the launch runs one. */
  version?: string
  env: Record<string, string>
  envToDelete: string[]
  spec: AcpLaunchSpec
  antigravityChatAuth?: AntigravityChatAuthConfig
}

/** The working directory a launch's process spawns in; see `AcpLaunchSpec.processCwd`. */
export async function acpProcessCwd(launch: {
  spec: Pick<AcpLaunchSpec, 'processCwd'>
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}): Promise<string> {
  return (await launch.spec.processCwd?.({ cwd: launch.cwd, env: launch.env })) ?? launch.cwd
}

/** Filtered user launch args, and full access (`own` asks the agent's own config). */
export async function resolveAcpLaunchUserOverrides(
  invocation: Pick<AcpLaunchInvocation, 'spec' | 'env'>,
  basis: Pick<StructuredAgentLaunchBasis, 'permissionMode' | 'record'>,
  resolveLaunchArgs?: () => Promise<string[]> | string[],
  cwd?: string
): Promise<{ userArgs: string[]; fullAccess: boolean }> {
  const { spec, env } = invocation
  const raw = spec.userLaunchArgs
    ? resolveLaunchArgs
      ? await resolveLaunchArgs()
      : (basis.record.launchArgs ?? [])
    : []
  const userArgs = spec.userLaunchArgs ? spec.userLaunchArgs(raw, env, cwd) : []
  const fullAccess =
    basis.permissionMode === 'full-access' ||
    (basis.permissionMode === 'own' && (await spec.ownPermissionGrantsFullAccess?.(env)) === true)
  return { userArgs, fullAccess }
}
