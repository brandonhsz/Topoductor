import { isClaudeToolUseContent } from '../../../shared/agent-hook-listener/providers/claude/transcripts/claude-tool-content'
import { withArtifactCapture } from '../../artifacts/claude/claude-artifact-structured-frames'
import { jsonFields } from '../../artifacts/claude/claude-artifact-json-fields'
import {
  editedPathFromToolUse,
  reportAgentWorkingPath
} from '../../agent-hooks/tool-events/agent-working-directory-observer'

// Chats skip Topo's PTY hooks (no pane key), so their edits reach the observer from frames.

/** Reports files a chat's tool calls edit, so worktrees in other projects nest under its workspace. */
export function observeClaudeFrameWorkingPaths(
  worktreeId: string | null,
  event: { type: string; message?: unknown }
): void {
  const frame = event.type === 'message' ? jsonFields(event.message) : null
  const content = frame?.type === 'assistant' ? jsonFields(frame.message)?.content : null
  if (!worktreeId || !Array.isArray(content)) {
    return
  }
  for (const block of content) {
    if (isClaudeToolUseContent(block)) {
      const tool = typeof block.name === 'string' ? block.name : null
      reportAgentWorkingPath(worktreeId, editedPathFromToolUse(tool, block.input))
    }
  }
}

/** Wraps a structured Claude session's event emitter with working-path observation. */
export function withWorkingPathObservation<
  Session,
  Events,
  Event extends { type: string; message?: unknown }
>(
  input: { launch?: { location: { workspaceId: string } } },
  emit: (session: Session, events: Events, event: Event) => void
): (session: Session, events: Events, event: Event) => void {
  const worktreeId = input.launch?.location.workspaceId ?? null
  return (session, events, event) => {
    try {
      observeClaudeFrameWorkingPaths(worktreeId, event)
    } catch (error) {
      console.warn('[claude-structured] could not read working paths from a frame', error)
    }
    emit(session, events, event)
  }
}

/** Every observer a structured Claude chat's frames feed: artifact capture and working paths. */
export function withClaudeFrameObservers<
  Session,
  Events,
  Event extends { type: string; message?: unknown }
>(
  input: { identity: { sessionId: string }; launch?: { location: { workspaceId: string } } },
  emit: (session: Session, events: Events, event: Event) => void
): (session: Session, events: Events, event: Event) => void {
  return withArtifactCapture(input, withWorkingPathObservation(input, emit))
}
