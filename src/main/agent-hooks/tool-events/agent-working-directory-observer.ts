import { isAbsolute } from 'node:path'
import { parseAgentHookJson } from '../../../shared/agent-hook-listener/request-body'
import { FILE_EDIT_TOOLS } from '../../harness/harness-edit-guard'

export type AgentWorkingDirectoryObservation = {
  /** Workspace that owns the agent's pane. */
  worktreeId: string
  /** Where the agent works: its cwd, or a file it edits outside it. */
  path: string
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

function firstString(
  source: Record<string, unknown> | null,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const value = source?.[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
  }
  return null
}

function readHook(body: unknown): Record<string, unknown> | null {
  const rawPayload = record(body)?.payload
  try {
    return record(typeof rawPayload === 'string' ? parseAgentHookJson(rawPayload) : rawPayload)
  } catch {
    return null
  }
}

/** The `cwd` agents put in their hook payloads (Claude Code, Codex, Gemini…), when present. */
export function readAgentHookCwd(body: unknown): string | null {
  return firstString(readHook(body), ['cwd'])
}

/**
 * The absolute file an edit tool writes. Agents often edit another checkout by path without
 * changing their cwd, so this is the only trace of where they actually work.
 */
export function editedPathFromToolUse(tool: string | null, toolInput: unknown): string | null {
  if (!tool || !FILE_EDIT_TOOLS.has(tool)) {
    return null
  }
  const path = firstString(record(toolInput), ['file_path', 'filePath', 'notebook_path', 'path'])
  return path && isAbsolute(path) ? path : null
}

export function readAgentHookEditedPath(body: unknown): string | null {
  const hook = readHook(body)
  return editedPathFromToolUse(
    firstString(hook, ['tool_name', 'toolName', 'tool']),
    hook?.tool_input ?? hook?.toolInput ?? hook?.input ?? hook?.args
  )
}

/** Reports where a workspace's agent works; never throws into the caller. */
export function reportAgentWorkingPath(worktreeId: string | null | undefined, path: string | null) {
  if (!observer || !worktreeId || !path) {
    return
  }
  try {
    observer({ worktreeId, path })
  } catch (error) {
    console.warn('[agent-hooks] working-directory observer failed:', error)
  }
}

/** Called for hook posts status ingestion accepted; never throws into the hook response. */
export function observeAgentWorkingDirectory(
  owner: { worktreeId?: string | null },
  body: unknown
): void {
  if (!observer || !owner.worktreeId) {
    return
  }
  for (const path of new Set([readAgentHookCwd(body), readAgentHookEditedPath(body)])) {
    reportAgentWorkingPath(owner.worktreeId, path)
  }
}
