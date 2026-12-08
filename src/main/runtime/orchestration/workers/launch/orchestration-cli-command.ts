import type { RuntimePtyWorktreeRecord } from '../../../terminal/records/runtime-terminal-state-records'
import { isStructuredWorkerHandle } from '../../../../../shared/orchestration/workers/structured-worker-handle'
import { parseTopoSessionAddress } from '../../../../../shared/topo-session-address'
import type { ProjectExecutionRuntimeResolution } from '../../../../../shared/execution-host/project-execution-runtime'
import { isWslUncPath } from '../../../../../shared/wsl-paths'
import { splitWorktreeIdForFilesystem } from '../../../../../shared/worktree/id'
import { getAppEnvironment, hasAppEnvironment } from '../../../../../shared/app-environment'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { TerminalAgent } from '../../../../../shared/agent-status/identity/terminal-agent'
import {
  readStructuredAgentSessionRecord,
  resolveStructuredWorkerIdentity,
  structuredWorkerSession
} from '../../terminal-authority/structured-sessions/structured-worker-authority'

export type OrchestrationCliCommand = 'topo' | 'topo-dev' | 'topo-ide'

/** Dev builds run the CLI as `topo-dev`; a packaged app, or a process with no app, must not advertise it. */
export function runtimeOrchestrationCliCommand(): OrchestrationCliCommand | undefined {
  return hasAppEnvironment() && !getAppEnvironment().isPackaged() ? 'topo-dev' : undefined
}

/** What a local, non-WSL terminal is told to run; a structured session is always one. */
export function localOrchestrationCliCommand(): OrchestrationCliCommand {
  return runtimeOrchestrationCliCommand() ?? 'topo'
}

export function resolveTerminalOrchestrationCliCommand(args: {
  connectionId: string | null
  isWsl: boolean | null | undefined
  worktreeId: string
  projectRuntime?: ProjectExecutionRuntimeResolution
  runtimeCliCommand?: OrchestrationCliCommand
}): OrchestrationCliCommand {
  if (args.connectionId) {
    return 'topo'
  }
  if (args.runtimeCliCommand) {
    return args.runtimeCliCommand
  }
  if (args.isWsl !== null && args.isWsl !== undefined) {
    return args.isWsl ? 'topo-ide' : 'topo'
  }
  if (args.projectRuntime?.status === 'resolved' && args.projectRuntime.runtime.kind === 'wsl') {
    return 'topo-ide'
  }

  const worktreePath = splitWorktreeIdForFilesystem(args.worktreeId)?.worktreePath
  return worktreePath && isWslUncPath(worktreePath) ? 'topo-ide' : 'topo'
}

export function resolveRuntimeTerminalOrchestrationCliCommand(
  handle: string,
  source: {
    resolvePtyId: (handle: string) => string | null | undefined
    getPty: (ptyId: string) => RuntimePtyWorktreeRecord | undefined
    getProjectRuntime: (
      pty: RuntimePtyWorktreeRecord
    ) => ProjectExecutionRuntimeResolution | undefined
  }
): OrchestrationCliCommand {
  // A structured session runs in this process: it is told what the structured mail lane types.
  if (isStructuredWorkerHandle(handle) || parseTopoSessionAddress(handle)) {
    return localOrchestrationCliCommand()
  }
  let pty: RuntimePtyWorktreeRecord | null = null
  try {
    const ptyId = source.resolvePtyId(handle)
    pty = ptyId ? (source.getPty(ptyId) ?? null) : null
  } catch {
    return 'topo'
  }
  if (!pty) {
    return 'topo'
  }
  return resolveTerminalOrchestrationCliCommand({
    connectionId: pty.connectionId,
    isWsl: pty.isWsl,
    worktreeId: pty.worktreeId,
    runtimeCliCommand: runtimeOrchestrationCliCommand(),
    projectRuntime: source.getProjectRuntime(pty)
  })
}

/** Prefer a live agent observed during admission over the cached PTY agent, then the launch agent;
 *  undefined when unknown, so the preamble keeps its default wording. */
export function resolveDispatchRunsInAntigravity(
  cached: boolean | undefined,
  observedAgent: TerminalAgent | null | undefined,
  fallbackAgent?: string | null
): boolean | undefined {
  if (observedAgent != null) {
    return observedAgent === 'antigravity'
  }
  return cached ?? (fallbackAgent ? fallbackAgent === 'antigravity' : undefined)
}

/** Re-checks the live foreground on reused explicit terminals, which may switch agent during the readiness wait. */
export async function resolveDeliveryRunsInAntigravity(
  runtime: {
    getTerminalRunsInAntigravity?(handle: string): boolean | undefined
    identifyLiveTerminalAgent?(handle: string): Promise<TerminalAgent | null>
  },
  handle: string,
  options: { recheckLiveForeground: boolean; fallbackAgent?: string | null }
): Promise<boolean | undefined> {
  const observedAgent = options.recheckLiveForeground
    ? await runtime.identifyLiveTerminalAgent?.(handle)
    : null
  return resolveDispatchRunsInAntigravity(
    runtime.getTerminalRunsInAntigravity?.(handle),
    observedAgent,
    options.fallbackAgent
  )
}

export function resolveStructuredSessionAgent(
  handle: string,
  db: OrchestrationDb | null | undefined
): string | null {
  try {
    const sessionId = parseTopoSessionAddress(handle)
    if (sessionId) {
      const running = structuredWorkerSession({ sessionId })
      return running.kind !== 'unverifiable'
        ? running.record.provider
        : (readStructuredAgentSessionRecord(sessionId)?.provider ?? null)
    }
    const identity = resolveStructuredWorkerIdentity(handle, db)
    if (!identity) {
      return null
    }
    const running = structuredWorkerSession(identity)
    if (running.kind !== 'unverifiable') {
      return running.record.provider
    }
    return identity.agent ?? readStructuredAgentSessionRecord(identity.sessionId)?.provider ?? null
  } catch {
    return null
  }
}

/** Whether a dispatch target runs Antigravity, whose terminal sandbox blocks Topo's runtime; undefined when unknown. */
export function resolveRuntimeTerminalRunsInAntigravity(
  handle: string,
  source: {
    resolvePtyId: (handle: string) => string | null | undefined
    getPty: (ptyId: string) => RuntimePtyWorktreeRecord | undefined
    orchestrationDb?: OrchestrationDb | null
  }
): boolean | undefined {
  if (isStructuredWorkerHandle(handle) || parseTopoSessionAddress(handle)) {
    const agent = resolveStructuredSessionAgent(handle, source.orchestrationDb)
    return agent ? agent === 'antigravity' : undefined
  }
  let pty: RuntimePtyWorktreeRecord | undefined
  try {
    const ptyId = source.resolvePtyId(handle)
    pty = ptyId ? source.getPty(ptyId) : undefined
  } catch {
    return undefined
  }
  const agent = pty ? (pty.foregroundAgent ?? pty.launchAgent ?? pty.launchCommandAgent) : null
  return agent ? agent === 'antigravity' : undefined
}
