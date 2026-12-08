import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import type { AgentToolCallOwner } from '../../agent-hooks/tool-events/agent-tool-call-reader'
import type { ClaudeArtifactCapture, ClaudeArtifactToolCall } from './claude-artifact-capture'

// Where Claude's publishes enter capture: PTY hook posts and structured chat frames.

type CaptureTarget = Pick<ClaudeArtifactCapture, 'capturePostToolUse' | 'captureToolCall'>

let target: CaptureTarget | null = null

export function setClaudeArtifactCaptureTarget(next: CaptureTarget | null): void {
  target = next
}

function warnOnFailure(run: Promise<void>): void {
  void run.catch((error: unknown) => {
    console.warn('[claude-artifacts] capture failed', error)
  })
}

/** Hands an accepted Claude hook post to capture without delaying the hook's answer. */
export function observeClaudeArtifactPublish(
  source: AgentHookSource,
  body: unknown,
  owner: AgentToolCallOwner | null
): void {
  if (source === 'claude' && owner && target) {
    warnOnFailure(target.capturePostToolUse(source, body, owner))
  }
}

/** Hands a structured chat session's finished tool call to capture in the background. */
export function observeClaudeArtifactToolCall(call: ClaudeArtifactToolCall): void {
  if (target) {
    warnOnFailure(target.captureToolCall(call))
  }
}
