import { useMemo } from 'react'
import type { NativeChatSubagentRow } from '../../../../../shared/native-chat/transcript/native-chat-transcript-projection'
import type { NativeChatTurnRows } from '../conversation/slots/use-native-chat-turn-membership'
import { useNativeChatTurnClaudeArtifacts } from './claude-artifacts/use-native-chat-turn-claude-artifacts'
import { useNativeChatTurnOpenedPullRequests } from './pull-requests/use-native-chat-turn-opened-pull-requests'

/** The cards each turn ends with: pull requests it opened and Claude artifacts it published. */
export function useNativeChatTurnCards(
  turns: NativeChatTurnRows | null,
  subagentRows: readonly NativeChatSubagentRow[]
) {
  const opened = useNativeChatTurnOpenedPullRequests(turns, subagentRows)
  const artifacts = useNativeChatTurnClaudeArtifacts(turns, subagentRows)
  const byTurn = useMemo(
    () => ({ openedPullRequests: opened.byTurn, claudeArtifacts: artifacts.byTurn }),
    [opened.byTurn, artifacts.byTurn]
  )
  return { byTurn, latestChangeKey: opened.latestChangeKey }
}
