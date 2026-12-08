import { setTimeout as delay } from 'node:timers/promises'
import { observeAcpForkSupport } from '../capabilities/acp-fork-support'
import {
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentResolutionOperation
} from '../../native-chat/structured-agent-command-resolution'
import type { AgentSessionModelOption } from '../../../shared/agent-session/agent-session-wire'
import type { AcpSessionModelDiscovery } from './acp-model-discovery-policy'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import {
  acpSessionAuthOptions,
  type AcpSessionStarted,
  type AcpSessionStartOptions
} from '../protocol/acp-session-setup'
import type { AntigravityChatAuthConfig } from '../../../shared/antigravity-chat-auth-config'
import { AcpStructuredOptions } from '../options/acp-structured-options'
import { acpConfiguredSelection } from '../options/acp-new-session-model'
import type {
  InitializeResponse,
  SetSessionConfigOptionResponse
} from '../generated/acp-protocol.generated'
import { withTimeout } from '../../../shared/promise-timeout-fallback'
import { AcpAgentError } from '../transport/acp-errors'

/** Session-free capability boundary: no session methods are exposed. */
export type AcpModelCatalogConnection = {
  initialize(): Promise<InitializeResponse>
  requestSessionFreeExtension(method: string, params: unknown): Promise<unknown>
  close(): Promise<unknown>
}

export type AcpModelCatalogSessionConnection = Omit<
  AcpModelCatalogConnection,
  'requestSessionFreeExtension'
> & {
  start(options: AcpSessionStartOptions): Promise<AcpSessionStarted>
  setConfigOption(configId: string, value: string): Promise<SetSessionConfigOptionResponse>
  deleteSession(sessionId: string): Promise<unknown>
}

// OpenCode can answer -32603 while its providers are still opening; a later attempt lists them.
async function startListingSession(
  connection: AcpModelCatalogSessionConnection,
  workspace: string,
  operation?: StructuredAgentResolutionOperation,
  auth?: Pick<
    AcpSessionStartOptions,
    'authMethodId' | 'authenticateBeforeSession' | 'authMethodUnavailableMessage'
  >
): Promise<AcpSessionStarted> {
  for (const backoffMs of [250, 500]) {
    try {
      return await connection.start({ cwd: workspace, mcpServers: [], ...auth })
    } catch (error) {
      if (!(error instanceof AcpAgentError && error.code === -32603)) {
        throw error
      }
    }
    await delay(backoffMs, undefined, { signal: operation?.signal })
    assertStructuredAgentResolutionCurrent(operation)
  }
  return connection.start({ cwd: workspace, mcpServers: [], ...auth })
}

export async function readSessionModels(
  spec: AcpLaunchSpec,
  listing: AcpSessionModelDiscovery,
  connection: AcpModelCatalogSessionConnection,
  workspace: string,
  operation?: StructuredAgentResolutionOperation,
  selectedModels?: readonly string[],
  ready?: (cleanup: () => Promise<unknown>) => void,
  onStarted?: (sessionId: string) => void,
  authContext?: {
    env: Readonly<Record<string, string>>
    antigravityChatAuth?: AntigravityChatAuthConfig
  }
): Promise<{
  models: AgentSessionModelOption[]
  attemptedModels: string[]
  /** With an agent's own settings read, what its new chats start on; `{}` when unknown. */
  configured?: { model?: string; effort?: string }
}> {
  const initialized = await connection.initialize()
  assertStructuredAgentResolutionCurrent(operation)
  observeAcpForkSupport(spec.agent, initialized)
  const deletes = Boolean(initialized.agentCapabilities?.sessionCapabilities?.delete)
  if (!deletes && !listing.argsInSessionFolder && !listing.discardSession) {
    throw new Error(`${spec.agent} cannot delete a session, so it lists its models only in chats`)
  }
  const auth = authContext
    ? acpSessionAuthOptions(spec, initialized, authContext.env, authContext.antigravityChatAuth)
    : undefined
  const started = await startListingSession(connection, workspace, operation, auth)
  onStarted?.(started.sessionId)
  let stopped = false
  const cleanup = async (): Promise<void> => {
    stopped = true
    if (deletes) {
      await connection.deleteSession(started.sessionId).catch((error: unknown) => {
        console.warn(`[acp-model-catalog] ${spec.agent} kept its listing session:`, error)
      })
    }
  }
  // Startup and menu discovery have separate budgets; cleanup also runs on cancellation.
  ready?.(cleanup)
  const options = new AcpStructuredOptions(spec.dialect)
  options.adoptSession(started.response, 'new')
  // Read before probing moves the session: a chat its settings do not move starts here.
  const openedOn = spec.configuredModel ? options.configuredDefault() : undefined
  let models = options.read().models
  const attemptedModels: string[] = []
  try {
    if (spec.dialect.effortChangesModel) {
      const byId = new Map(models.map((model) => [model.id, model]))
      const targets = selectedModels ? selectedModels.flatMap((id) => byId.get(id) ?? []) : models
      const sweep = async () => {
        for (const model of targets) {
          if (stopped) {
            return
          }
          assertStructuredAgentResolutionCurrent(operation)
          if (model.effortsKnown !== false) {
            continue
          }
          attemptedModels.push(model.id)
          try {
            for (let attempt = 0; attempt < 2 && !stopped; attempt++) {
              const write = options.write('model', model.id)
              if (write?.method !== 'config') {
                break
              }
              const reply = await connection.setConfigOption(write.configId, write.value)
              if (stopped) {
                return
              }
              assertStructuredAgentResolutionCurrent(operation)
              options.adoptConfigOptions(reply.configOptions)
              const observed = options.read()
              if (observed.current.model !== model.id) {
                continue
              }
              const known = observed.models.find((row) => row.id === model.id)
              if (known) {
                models = models.map((row) => (row.id === model.id ? known : row))
              }
              break
            }
          } catch {
            assertStructuredAgentResolutionCurrent(operation)
          }
        }
      }
      await withTimeout(sweep(), 5_000, undefined)
    }
    assertStructuredAgentResolutionCurrent(operation)
    if (!authContext || !spec.configuredModel) {
      return { models, attemptedModels }
    }
    // The session opened on the agent's built-in default; its chats start on the settings model
    // when the session lists it, else where it opened, so a removed model cannot stay the default.
    const settings = acpConfiguredSelection(
      spec.dialect,
      await spec.configuredModel(authContext.env),
      started.response.models?.availableModels,
      models
    )
    const model = settings?.model ?? openedOn?.modelId
    const effort = settings?.model ? settings.effort : openedOn?.effort
    return {
      models,
      attemptedModels,
      configured: model ? { model, ...(effort ? { effort } : {}) } : {}
    }
  } finally {
    if (!ready) {
      await cleanup()
    }
  }
}
