import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionExecutionOptions } from '../../../../shared/agent-session/options/agent-session-execution-options'
import type { StructuredAgentSessionAdmitFreshInput } from '../delivery/structured-agent-session-input-admission'

/** What Topo put ahead of the person's own message: whole leading blocks, or the leading
 *  characters of the one text block their words were merged into. */
export type AgentSessionPrependedContext = { blocks: number } | { textChars: number }

export type StructuredAgentSessionDispatchInput = {
  sessionId: string
  clientMessageId: string
  body: AgentJournalMessageItem
  /** Topo's context at the head of `body`, so the adapter can tell it from the person's words. */
  prependedContext?: AgentSessionPrependedContext
  /** Apply immutable submission choices only to this dispatch. */
  executionOptions?: AgentSessionExecutionOptions
  /** Abort only before provider write, preserving the original signal reason so the host knows it was unwritten. */
  signal?: AbortSignal
  fence: number
  /** Preserve submission time as the opened turn’s requestedAt. */
  requestedAt?: number
  beforeDispatch?: () => Promise<void>
  /** Whether the host still owns this exact child after asynchronous preparation. */
  isCurrent?: () => boolean
  admitFreshInput?: StructuredAgentSessionAdmitFreshInput
  /** Mark preparation before choices mutate the provider. */
  onInputPreparation?: () => void
  /** Checkpoint between choice application and execution-evidence capture. */
  onExecutionSnapshot?: () => void
}

/** Where Topo's context ends in `sent`: every prepend keeps the person's own blocks after it, or
 *  merges a words-only message into one text block ending with its words. */
export function agentSessionPrependedContext(
  own: AgentJournalMessageItem,
  sent: AgentJournalMessageItem
): AgentSessionPrependedContext | undefined {
  if (sent === own) {
    return undefined
  }
  const blocks = sent.blocks.length - own.blocks.length
  if (blocks > 0 && own.blocks.every((block, index) => sent.blocks[blocks + index] === block)) {
    return { blocks }
  }
  const [merged] = sent.blocks
  // Words as the agent joins them (see `withStoppedHistory`).
  const words = own.blocks
    .flatMap((block) => (block.type === 'text' && block.text.length > 0 ? [block.text] : []))
    .join('\n')
  return sent.blocks.length === 1 && merged?.type === 'text' && merged.text.endsWith(words)
    ? { textChars: merged.text.length - words.length }
    : undefined
}
