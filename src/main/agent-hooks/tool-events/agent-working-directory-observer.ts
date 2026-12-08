import { parseAgentHookJson } from '../../../shared/agent-hook-listener/request-body'

export type AgentWorkingDirectoryObservation = {
  /** Workspace that owns the agent's pane. */
  worktreeId: string
  cwd: string
}

type Observer = (observation: AgentWorkingDirectoryObservation) => void

let observer: Observer | null = null

/** One listener: hook posts name where the agent works, which may be another workspace's checkout. */
export function setAgentWorkingDirectoryObserver(next: Observer | null): void {
  observer = next
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

/** The `cwd` agents put in their hook payloads (Claude Code, Codex, Gemini…), when present. */
export function readAgentHookCwd(body: unknown): string | null {
  const rawPayload = record(body)?.payload
  let hook: Record<string, unknown> | null = null
  try {
    hook = record(typeof rawPayload === 'string' ? parseAgentHookJson(rawPayload) : rawPayload)
  } catch {
    return null
  }
  const cwd = hook?.cwd
  return typeof cwd === 'string' && cwd.trim().length > 0 ? cwd.trim() : null
}

/** Called for hook posts status ingestion accepted; never throws into the hook response. */
export function observeAgentWorkingDirectory(
  owner: { worktreeId?: string | null },
  body: unknown
): void {
  if (!observer || !owner.worktreeId) {
    return
  }
  const cwd = readAgentHookCwd(body)
  if (!cwd) {
    return
  }
  try {
    observer({ worktreeId: owner.worktreeId, cwd })
  } catch (error) {
    console.warn('[agent-hooks] working-directory observer failed:', error)
  }
}
