import { observeAcpForkSupport } from '../capabilities/acp-fork-support'
import {
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentResolutionOperation
} from '../../native-chat/structured-agent-command-resolution'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentCliVersionReader } from '../../agent-launch/preflight/agent-cli-version-probe'
import type { AgentModelCatalogProbe } from '../../native-chat/agent-model-catalog/agent-model-catalog-store'
import {
  runAgentModelCatalogListing,
  runAgentModelCatalogSession
} from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { AgentModelCatalogListingStoppedError } from '../../native-chat/agent-model-catalog/agent-model-catalog-failures'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import type { ProviderAcquisitionConnection } from '../../provider-process/provider-acquisition-starts'
import type { AgentSessionModelOption } from '../../../shared/agent-session/agent-session-wire'
import {
  createAcpAgentConnection,
  type AcpAgentConnectionOptions
} from '../process/acp-agent-connection'
import { acpClientInfo } from '../launch/acp-client-info'
import { acpRunFolder } from '../launch/acp-private-temp'
import {
  acpListingDependsOnRelease,
  acpListingNeedsChatFolder,
  acpModelListingForRelease
} from './acp-model-discovery-policy'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import { checkAcpLaunchVersion } from '../launch/acp-launch-version'
import { resolveAcpLaunchInvocation } from '../launch/acp-structured-launch-resolution'
import {
  acpProcessCwd,
  type AcpLaunchInvocation,
  type AcpLaunchInvocationDeps
} from '../launch/acp-launch-invocation'
import { enterAcpListingGate } from './acp-listing-launch-gate'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/agent-session-account-home'
import { AcpAgentError } from '../transport/acp-errors'
import { AgentModelCatalogUnavailableError } from '../../native-chat/agent-model-catalog/agent-model-catalog-unavailable'
import { acpListingSessionDiscard } from './acp-listing-session-discard'
import { prepareAcpListingAccount } from './acp-listing-account'
import { acpLaunchSpecForAccount } from '../launch/acp-launch-command'
import {
  readSessionModels,
  type AcpModelCatalogConnection,
  type AcpModelCatalogSessionConnection
} from './acp-listing-session-models'

export type { AcpModelCatalogConnection, AcpModelCatalogSessionConnection }

type AcpListingConnect<C> = (
  launch: ProviderProcessLaunch,
  options?: AcpAgentConnectionOptions
) => C & ProviderAcquisitionConnection

export type AcpModelCatalogProbeDeps = AcpLaunchInvocationDeps & {
  probeVersion?: AgentCliVersionReader
  connect?: AcpListingConnect<AcpModelCatalogConnection>
  connectSession?: AcpListingConnect<AcpModelCatalogSessionConnection>
  runListing?: typeof runAgentModelCatalogListing
}

/** Uses the same binary, account and scrubbed environment as chats. */
export function createAcpModelCatalogProbe(
  agentSpec: AcpLaunchSpec,
  deps: AcpModelCatalogProbeDeps
): AgentModelCatalogProbe {
  const probe: AgentModelCatalogProbe = async (accountHome, options) => {
    const operation = options?.operation ?? { signal: options?.signal }
    assertStructuredAgentResolutionCurrent(operation)
    // The home's own backend lists: agy on Topo's home runs with that home's arguments.
    const spec = acpLaunchSpecForAccount(agentSpec, accountHome)
    const discovery = spec.modelDiscovery
    if (discovery.kind === 'unavailable') {
      throw new Error(discovery.reason)
    }
    const workspace = options?.workspacePath
    // Reject folderless session discovery before spawning even a version probe.
    if (!workspace && acpListingNeedsChatFolder(discovery)) {
      throw folderlessListing(spec)
    }
    // Start in home; only explicit chat-folder discovery reads project config.
    const cwd = deps.homePath ?? homedir()
    const { command, prefixArgs, env, envToDelete, antigravityChatAuth } =
      await resolveAcpLaunchInvocation(agentSpec, accountHome, {
        ...deps,
        operation,
        resolveWorkingDirectory: () => cwd
      })
    assertStructuredAgentResolutionCurrent(operation)
    const release = await checkAcpLaunchVersion(
      spec,
      { command, prefixArgs, cwd, env },
      acpListingDependsOnRelease(discovery),
      deps.probeVersion
    )
    assertStructuredAgentResolutionCurrent(operation)
    if (release.status === 'tooOld') {
      throw new Error(`${spec.agent} at ${command} does not run structured chats`)
    }
    const listing = acpModelListingForRelease(discovery, release.version)
    if (listing === null) {
      throw new Error(`${spec.agent} at ${command} lists its models only through its chats`)
    }
    const gate = await enterAcpListingGate(spec.launchGate, options?.signal, accountHome)
    const authSnapshot = spec.captureAuthSnapshot?.({ antigravityChatAuth, env, envToDelete })
    let models: AgentSessionModelOption[]
    let attemptedModels: string[] | undefined
    let configured: { model?: string; effort?: string } | undefined
    try {
      ;({ models, attemptedModels, configured } = await listAcpModels({
        spec,
        deps,
        listing,
        gate,
        accountHome,
        operation,
        workspace,
        cwd,
        invocation: { command, prefixArgs, env, envToDelete, antigravityChatAuth },
        selectedModels: options?.selectedModels
      }))
    } catch (error) {
      throw gate.stopped(error)
    } finally {
      gate.leave()
    }
    if (models.length === 0) {
      throw new Error(`${spec.agent} listed no models`)
    }
    spec.onAuthObserved?.(true, { antigravityChatAuth, env, envToDelete, authSnapshot })
    return {
      models,
      origin: 'probe',
      ...(attemptedModels ? { attemptedModels } : {}),
      ...(configured ? { configured } : {})
    }
  }
  return async (home, options) => {
    try {
      return await probe(home, options)
    } catch (error) {
      if (error instanceof AcpAgentError && error.code === -32000) {
        throw new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' })
      }
      throw error
    }
  }
}

async function listAcpModels(input: {
  spec: AcpLaunchSpec
  deps: AcpModelCatalogProbeDeps
  listing: NonNullable<ReturnType<typeof acpModelListingForRelease>>
  gate: Awaited<ReturnType<typeof enterAcpListingGate>>
  accountHome: AgentSessionAccountHome
  operation: StructuredAgentResolutionOperation
  workspace: string | undefined
  cwd: string
  invocation: Pick<
    AcpLaunchInvocation,
    'command' | 'prefixArgs' | 'env' | 'envToDelete' | 'antigravityChatAuth'
  >
  selectedModels: readonly string[] | undefined
}): Promise<{
  models: AgentSessionModelOption[]
  attemptedModels?: string[]
  configured?: { model?: string; effort?: string }
}> {
  const { spec, deps, listing, gate, accountHome, operation, workspace, cwd } = input
  const { command, prefixArgs, env, envToDelete, antigravityChatAuth } = input.invocation
  const current = () => assertStructuredAgentResolutionCurrent(operation)
  await prepareAcpListingAccount(spec, env, antigravityChatAuth, current, envToDelete)
  const launch = {
    command,
    args: [...prefixArgs, ...spec.args({ fullAccess: false, pluginDir: null })],
    cwd: await acpProcessCwd({ spec, cwd, env }),
    env,
    envToDelete
  }
  const run = { label: spec.agent, signal: gate.signal }
  // Chats send this identity, and some servers list models only to clients they allowlist.
  const connectionOptions = { clientInfo: acpClientInfo(spec) }
  if (listing.kind === 'command') {
    const stdout = await (deps.runListing ?? runAgentModelCatalogListing)(
      {
        command,
        args: [...prefixArgs, ...listing.args],
        cwd: workspace ?? cwd,
        env,
        envToDelete
      },
      { site: `${spec.agent}-model-catalog-probe`, signal: gate.signal }
    )
    return { models: listing.parse(stdout) }
  }
  if (listing.kind === 'session') {
    const inPrivateFolder = listing.inPrivateFolder === true
    if (!workspace && !inPrivateFolder) {
      throw folderlessListing(spec)
    }
    // Remove disposable session storage after the process closes.
    const folderArgs = listing.argsInSessionFolder
    const folder =
      folderArgs || inPrivateFolder
        ? await (listing.createSessionFolder?.(deps.dataDirectory) ??
            acpRunFolder(join(deps.dataDirectory, 'acp-listing-sessions', spec.agent)))
        : null
    const sessionCwd = inPrivateFolder && folder ? folder.path : (workspace ?? cwd)
    const started: string[] = []
    try {
      current()
      const args =
        folderArgs && folder
          ? await folderArgs(folder.path, launch.args, env, { antigravityChatAuth })
          : launch.args
      current()
      return await runAgentModelCatalogSession(
        () =>
          gate.retain(
            (deps.connectSession ?? createAcpAgentConnection)(
              { ...launch, args },
              connectionOptions
            )
          ),
        (connection, ready) =>
          readSessionModels(
            spec,
            listing,
            connection,
            sessionCwd,
            operation,
            input.selectedModels,
            spec.dialect.effortChangesModel ? ready : undefined,
            gate.onSession(started),
            { env, antigravityChatAuth }
          ),
        run
      )
    } finally {
      await acpListingSessionDiscard(
        spec.agent,
        listing,
        accountHome,
        sessionCwd,
        { ...launch, prefixArgs },
        deps.runListing
      )?.(started)
      await folder?.remove()
    }
  }
  const models = await runAgentModelCatalogSession(
    () => gate.retain((deps.connect ?? createAcpAgentConnection)(launch, connectionOptions)),
    async (connection) => {
      const initialized = await connection.initialize()
      current()
      observeAcpForkSupport(spec.agent, initialized)
      gate.sessionStarted()
      return listing.read(initialized, connection)
    },
    run
  )
  return { models }
}

const folderlessListing = (spec: AcpLaunchSpec) =>
  new AgentModelCatalogListingStoppedError(`${spec.agent} lists in a chat's folder`)
