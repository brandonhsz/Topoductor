import { CLAUDE_ARTIFACT_TOOL_NAME } from '../../../shared/artifacts/claude-artifact-publish-parse'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../shared/agent-session/view/structured-agent-session-projection'
import {
  claudeToolResultFailed,
  isClaudeToolResultContent,
  isClaudeToolUseContent
} from '../../../shared/claude-tool-content'
import type { ClaudeArtifactToolCall } from './claude-artifact-capture'
import { observeClaudeArtifactToolCall } from './claude-artifact-capture-entry'
import { jsonFields } from './claude-artifact-json-fields'

// Pairs a structured Claude chat's `Artifact` tool_use with its tool_result, the chat's PostToolUse.

const MAX_PENDING_CALLS = 64

export type ClaudeArtifactStructuredFramesOptions = {
  /** Topo's structured session id (the chat), not Claude's provider session id. */
  sessionId: string
  worktreeId: string | null
  capture?: (call: ClaudeArtifactToolCall) => void
}

function isArtifactTool(name: unknown): boolean {
  return typeof name === 'string' && name.split('__').at(-1) === CLAUDE_ARTIFACT_TOOL_NAME
}

function contentBlocks(frame: Record<string, unknown>): unknown[] {
  const content = jsonFields(frame.message)?.content
  return Array.isArray(content) ? content : []
}

/** Watches one chat's session events; `observe` never throws into the session's delivery. */
export function createClaudeArtifactStructuredFrames(
  options: ClaudeArtifactStructuredFramesOptions
): {
  observe: (event: { type: string; message?: unknown }) => void
} {
  const pending = new Map<string, { tool: string; input: unknown }>()
  const capture = options.capture ?? observeClaudeArtifactToolCall
  let cwd: string | null = null
  const paneKey = structuredAgentSessionPaneKey(
    structuredAgentSessionTabId(options.sessionId),
    options.sessionId
  )
  const observeUse = (frame: Record<string, unknown>): void => {
    for (const block of contentBlocks(frame)) {
      if (isClaudeToolUseContent(block) && isArtifactTool(block.name)) {
        pending.set(String(block.id), { tool: String(block.name), input: block.input ?? null })
        // Unanswered calls (interrupted turns) must not grow without bound.
        if (pending.size > MAX_PENDING_CALLS) {
          pending.delete(pending.keys().next().value ?? '')
        }
      }
    }
  }
  const observeResult = (frame: Record<string, unknown>): void => {
    for (const block of contentBlocks(frame)) {
      const fields = jsonFields(block)
      const id = isClaudeToolResultContent(block) ? fields?.tool_use_id : undefined
      const use = typeof id === 'string' ? pending.get(id) : undefined
      if (!fields || typeof id !== 'string' || !use) {
        continue
      }
      pending.delete(id)
      if (claudeToolResultFailed(fields)) {
        continue
      }
      // The frame's own structured result carries the version facts the text may omit.
      const structured = jsonFields(frame.tool_use_result)
      capture({
        tool: use.tool,
        input: use.input,
        output: structured ?? fields.content,
        cwd,
        origin: {
          surface: 'chat',
          worktreeId: options.worktreeId,
          paneKey,
          agentSessionId: options.sessionId
        }
      })
    }
  }
  return {
    observe: (event) => {
      const frame = event.type === 'message' ? jsonFields(event.message) : null
      try {
        if (frame?.type === 'system' && frame.subtype === 'init' && !frame.parent_tool_use_id) {
          cwd = typeof frame.cwd === 'string' && frame.cwd.length > 0 ? frame.cwd : cwd
        } else if (frame?.type === 'assistant') {
          observeUse(frame)
        } else if (frame?.type === 'user') {
          observeResult(frame)
        }
      } catch (error) {
        console.warn('[claude-artifacts] could not read a chat frame', error)
      }
    }
  }
}

/** Wraps a structured Claude session's event emitter so its chat publishes reach capture. */
export function withArtifactCapture<
  Session,
  Events,
  Event extends { type: string; message?: unknown }
>(
  input: { identity: { sessionId: string }; launch?: { location: { workspaceId: string } } },
  emit: (session: Session, events: Events, event: Event) => void
): (session: Session, events: Events, event: Event) => void {
  const frames = createClaudeArtifactStructuredFrames({
    sessionId: input.identity.sessionId,
    worktreeId: input.launch?.location.workspaceId ?? null
  })
  return (session, events, event) => {
    frames.observe(event)
    emit(session, events, event)
  }
}
