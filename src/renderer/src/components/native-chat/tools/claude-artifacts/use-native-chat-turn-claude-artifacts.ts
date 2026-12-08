import { useMemo } from 'react'
import type { NativeChatSubagentRow } from '../../../../../../shared/native-chat/transcript/native-chat-transcript-projection'
import {
  nativeChatTurnClaudeArtifacts,
  type NativeChatClaudeArtifactsCache,
  type NativeChatTurnClaudeArtifacts
} from '../../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { nativeChatRowsInTranscriptOrder } from '../../subagents/native-chat-subagent-sections'
import type { NativeChatTurnRows } from '../../conversation/slots/use-native-chat-turn-membership'

const NONE: NativeChatTurnClaudeArtifacts = { byTurn: new Map() }
// Per message: a streaming reply rescans only the rows it changed.
const evidenceCache: NativeChatClaudeArtifactsCache = new WeakMap()

/** Artifacts each turn published, counting subagents' calls in their owning turn. Unlike created
 *  pull requests, a publish's result opens with the line that names it, so a clipped head is
 *  enough and no whole output is fetched. */
export function useNativeChatTurnClaudeArtifacts(
  turns: NativeChatTurnRows | null,
  subagentRows: readonly NativeChatSubagentRow[]
): NativeChatTurnClaudeArtifacts {
  return useMemo(() => {
    if (!turns) {
      return NONE
    }
    const merged = nativeChatRowsInTranscriptOrder(turns.messages, turns.turnKeys, subagentRows)
    const found = nativeChatTurnClaudeArtifacts(merged.messages, merged.turnKeys, {
      partialTurnKey: turns.partialTurnKey,
      cache: evidenceCache
    })
    return found.byTurn.size === 0 ? NONE : found
  }, [subagentRows, turns])
}
