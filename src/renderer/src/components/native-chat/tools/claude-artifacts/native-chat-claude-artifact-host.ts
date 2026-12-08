import { createContext, useContext } from 'react'
import type { ClaudeArtifactPanelOrigin } from '@/store/slices/ui/claude-artifact-panel-slice'

/** The chat a card sits in: the host holding its records and the tab that draws the panel. */
export const NativeChatClaudeArtifactHostContext = createContext<ClaudeArtifactPanelOrigin | null>(
  null
)

const OUTSIDE_A_CHAT: ClaudeArtifactPanelOrigin = {
  target: { kind: 'local' },
  hostKey: null,
  worktreeId: null
}

export function useNativeChatClaudeArtifactHost(): ClaudeArtifactPanelOrigin {
  return useContext(NativeChatClaudeArtifactHostContext) ?? OUTSIDE_A_CHAT
}
