// Compose shared admission, cwd, environment, visuals and child sealing; agent parts add only agent-specific inputs and never set cwd/sealed env.

import { launchAccountFencedError } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import { toolFreeSession } from '../../../bots/bot-look-around-policy'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import * as relayFront from '../../../provider-relay/provider-relay-front-pins'
import type { StructuredAgentDefinition } from '../../../native-chat/agent-session-wire/providers/structured-agent-definition'
import * as visuals from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { resolveAgentSessionLaunchDirectory } from './agent-session-launch-directory'
import { admittedRecord } from './structured-agent-launch-record-admission'
import type { StructuredAgentAdapterContext } from '../installation/structured-agent-runtime-registration-types'
import * as structuredSessionChildEnv from '../environment/structured-session-child-env'
import { NO_LINKED_SKILLS } from '../../../native-chat/native-chat-skill-roots'
import type {
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchPart,
  StructuredAgentLaunchPartResolver,
  StructuredAgentLaunchReader,
  StructuredAgentLaunchResolver,
  StructuredAgentLaunchSources,
  StructuredLaunchRequest
} from './structured-agent-launch-composition-types'

export type {
  BotActionRulesOf,
  ComposedStructuredLaunch,
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchPart,
  StructuredAgentLaunchPartResolver,
  StructuredAgentLaunchReader,
  StructuredAgentLaunchResolver,
  StructuredAgentLaunchSources,
  StructuredLaunchRequest
} from './structured-agent-launch-composition-types'

/** The first call's arguments decide. */
function once<A extends unknown[], T>(read: (...args: A) => T): (...args: A) => T {
  let result: { value: T } | null = null
  return (...args) => (result ??= { value: read(...args) }).value
}

async function composedPart<L>(
  definition: StructuredAgentDefinition,
  sources: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>,
  input: Omit<StructuredLaunchRequest, 'spawnToken'> & { spawnToken?: string }
): Promise<
  StructuredAgentLaunchPart<L> & { cwd: string; explicitLaunchEnv: Record<string, string> }
> {
  const { identity, permissionMode, spawnToken, start, accountFence } = input
  const read = spawnToken === undefined
  await sources.awaitHostAccount?.()
  const record = admittedRecord(definition, sources.store, identity.sessionId)
  const launchEnv = once(() => sources.resolveAgentLaunchEnv?.(definition.agent) ?? {})
  const launchDirectory = once(() => resolveAgentSessionLaunchDirectory(sources, record))
  // The launch after one refused its daemon front gets its tools at the app's own address.
  const mayFront = !read && !relayFront.takeProviderRelayFrontRefused(record.sessionId)
  const pin = (front: string | null) =>
    !read && relayFront.pinProviderRelayFront({ chatKey: record.sessionId, spawnToken }, front)
  const readEnvironments = () => ({
    base: once(sources.resolveBaseEnvironment),
    agent: once(() => sources.resolveAgentEnvironment(definition.agent))
  })
  let environments = readEnvironments()
  const refresh = sources.refreshAfterMissingProgram
  const readOnly = sources.readOnlySession?.(record.sessionId) ?? null
  const toolFree = toolFreeSession(readOnly)
  const { suggestFromLook } = sources
  const basis: StructuredAgentLaunchBasis = {
    record,
    start,
    accountFence,
    ...(input.targetAccount ? { targetAccount: input.targetAccount } : {}),
    launchDirectory,
    baseEnvironment: () => environments.base(),
    launchEnv,
    sessionEnv: sources.resolveSessionEnv,
    environment: () => environments.agent(),
    // A read-only session gets no visuals folder, which is a place it could write.
    visuals: once(async () =>
      readOnly ? null : ((await sources.prepareVisuals?.(record.sessionId)) ?? null)
    ),
    // A launch asks once; the section is the first call's.
    instructions: (() => {
      let read: Promise<string | null> | null = null
      return (linkedSkills: string | null = null) =>
        (read ??= (async () =>
          sources.resolveInstructions
            ? sources.resolveInstructions(
                record,
                await launchDirectory(),
                linkedSkills,
                definition.instructionsEachStart
              )
            : linkedSkills)())
    })(),
    // A read-only session gets none: Look around keeps every tool off.
    toolServers: once(async (relays: boolean = false) => {
      const cwd = await launchDirectory()
      const tools =
        readOnly || !sources.resolveToolServers
          ? SessionMcpTools.none
          : await sources.resolveToolServers(record, cwd, relays && mayFront, spawnToken)
      // An agent given a daemon start's tool front may only run under that start.
      pin(tools.front)
      return tools
    }),
    linkedSkills: once(async () =>
      toolFree
        ? NO_LINKED_SKILLS
        : ((await sources.resolveLinkedSkills?.(record)) ?? NO_LINKED_SKILLS)
    ),
    ownSkills: once(async () =>
      toolFree ? [] : ((await sources.resolveOwnSkills?.(record)) ?? [])
    ),
    linkedSkillsRefused: (linkedSkills) =>
      sources.reportLinkedSkills?.(record.sessionId, linkedSkills),
    commandSettings: once(() => sources.resolveCommandSettings?.() ?? {}),
    ...(refresh
      ? {
          refreshAfterMissingProgram: async (askedAt) => {
            await refresh(askedAt)
            environments = readEnvironments()
          }
        }
      : {}),
    // Ask, whatever the chat chose: the agent's part answers its asks from the read-only allow-list.
    ...(readOnly ? { permissionMode: 'ask' as const } : permissionMode ? { permissionMode } : {}),
    readOnly,
    actionRules: readOnly ? null : (sources.botActionRules?.(record) ?? null),
    ...(readOnly === 'look-around' && suggestFromLook
      ? { suggest: (input) => suggestFromLook(record.sessionId, input) }
      : {}),
    toolFree
  }
  // A launch that resolves no tools leaves no earlier launch's pin behind.
  pin(null)
  await sources.prepareLaunch?.(record, await launchDirectory())
  const composed = await part(basis, identity)
  return {
    ...composed,
    // Why: applied once here so no agent can opt out of stripping the launching pane's identity.
    inheritedEnvToDelete: [
      ...structuredSessionChildEnv.STRUCTURED_CHILD_ENV_TO_DELETE,
      ...composed.inheritedEnvToDelete
    ],
    cwd: await basis.launchDirectory(),
    explicitLaunchEnv: launchEnv()
  }
}

export function composeStructuredLaunch<L>(
  definition: StructuredAgentDefinition,
  base: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchResolver<L> {
  return async (input) => {
    const { identity, spawnToken, targetAccount: target } = input
    if (target && (!['claude', 'codex'].includes(definition.agent) || !target.current())) {
      throw launchAccountFencedError()
    }
    const sources =
      target && definition.agent === 'codex' && base.resolveSessionEnv
        ? { ...base, resolveSessionEnv: once(base.resolveSessionEnv) }
        : base
    const resolved = await composedPart(definition, sources, part, input)
    try {
      const record = admittedRecord(definition, sources.store, identity.sessionId)
      const sessionEnv = (await sources.resolveSessionEnv?.(record, resolved)) ?? null
      const child = await structuredSessionChildEnv.sealStructuredLaunchChildAsync({
        agent: definition.agent,
        sessionId: identity.sessionId,
        spawnToken,
        env: resolved.env,
        envDefaults: resolved.envDefaults,
        inheritedEnvToDelete: resolved.inheritedEnvToDelete,
        explicitLaunchEnv: resolved.explicitLaunchEnv,
        sessionEnv,
        cliRuntimeCommand: resolved.cliRuntimeCommand,
        prepareSelectedCodexHomeForChat: sources.prepareSelectedCodexHomeForChat,
        logger: sources.logger
      })
      const gitHubEnv = (await sources.resolveGitHubEnv?.(record, child.env)) ?? {}
      admittedRecord(definition, sources.store, identity.sessionId)
      return {
        ...resolved.launch,
        cwd: resolved.cwd,
        env: { ...child.env, ...gitHubEnv },
        envToDelete: child.envToDelete,
        // PATH too: Codex starts each command from the login shell's, which puts the real gh first.
        commandEnv: { ...resolved.commandEnv, ...child.commandEnv, ...gitHubEnv }
      }
    } catch (error) {
      await resolved.launch.release?.().catch(() => undefined)
      throw error
    }
  }
}

export function composeStructuredLaunchRead<L>(
  definition: StructuredAgentDefinition,
  sources: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchReader<L> {
  return async (identity) => {
    const resolved = await composedPart(definition, sources, part, { identity })
    const { launch, cwd, env, inheritedEnvToDelete } = resolved
    admittedRecord(definition, sources.store, identity.sessionId)
    return { ...launch, cwd, env, envToDelete: [...inheritedEnvToDelete] }
  }
}

/** The shared launch inputs of the runtime an agent's adapter is built in. */
export function structuredAgentLaunchSources(
  context: Pick<StructuredAgentAdapterContext, 'deps' | 'store' | 'environment'>
): StructuredAgentLaunchSources {
  const { deps } = context
  return {
    store: context.store,
    resolveWorkspacePath: deps.resolveWorkspacePath,
    ...(deps.awaitHostAccount ? { awaitHostAccount: deps.awaitHostAccount } : {}),
    resolveBaseEnvironment: context.environment.resolveBaseEnvironment,
    resolveAgentEnvironment: context.environment.resolveAgentEnvironment,
    refreshAfterMissingProgram: context.environment.refreshAfterMissingProgram,
    ...(deps.resolveAgentLaunchEnv ? { resolveAgentLaunchEnv: deps.resolveAgentLaunchEnv } : {}),
    ...(deps.resolveSessionEnv ? { resolveSessionEnv: deps.resolveSessionEnv } : {}),
    ...(deps.resolveGitHubEnv ? { resolveGitHubEnv: deps.resolveGitHubEnv } : {}),
    ...(deps.prepareSelectedCodexHomeForChat
      ? { prepareSelectedCodexHomeForChat: deps.prepareSelectedCodexHomeForChat }
      : {}),
    logger: deps.logger,
    ...(deps.resolveAgentCommandSettings
      ? { resolveCommandSettings: deps.resolveAgentCommandSettings }
      : {}),
    ...(deps.resolveSessionInstructions
      ? { resolveInstructions: deps.resolveSessionInstructions }
      : {}),
    ...(deps.readOnlySession ? { readOnlySession: deps.readOnlySession } : {}),
    ...(deps.botActionRules ? { botActionRules: deps.botActionRules } : {}),
    ...(deps.suggestFromLook ? { suggestFromLook: deps.suggestFromLook } : {}),
    ...(deps.resolveSessionToolServers
      ? { resolveToolServers: deps.resolveSessionToolServers }
      : {}),
    ...(deps.prepareSessionLaunch ? { prepareLaunch: deps.prepareSessionLaunch } : {}),
    ...(deps.resolveSessionLinkedSkills
      ? { resolveLinkedSkills: deps.resolveSessionLinkedSkills }
      : {}),
    ...(deps.resolveSessionOwnSkills ? { resolveOwnSkills: deps.resolveSessionOwnSkills } : {}),
    ...(deps.reportSessionLinkedSkills
      ? { reportLinkedSkills: deps.reportSessionLinkedSkills }
      : {}),
    // Wired by the real hosts only, so a test runtime never loads the bundled skill.
    ...(deps.nativeChatVisuals
      ? {
          prepareVisuals: visuals.createNativeChatVisualsDelivery({
            stateDirectory: deps.stateDirectory,
            logger: deps.logger,
            isEnabled: deps.nativeChatVisuals.isEnabled
          })
        }
      : {})
  }
}
