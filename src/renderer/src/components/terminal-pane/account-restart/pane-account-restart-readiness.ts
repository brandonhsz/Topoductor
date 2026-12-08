import type { AppState } from '@/store/types'
import type { AccountRestartAgent } from '@/store/terminals/terminal-contracts'
import { isClaudePaneMidTurn } from '@/lib/agent-session/accounts/claude/claude-session-account-move'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'

/** PTYs whose queued account restart can run now: Codex at once, this tab's agy panes, and its Claude once its turn ends. */
export function selectReadyAccountRestartPtyIds(state: AppState, tabId: string): string[] {
  const pending = state.pendingPaneAccountRestarts
  const ready = Object.keys(pending).filter((ptyId) => pending[ptyId] === 'codex')
  const ptyIdsByLeafId = state.terminalLayoutsByTabId[tabId]?.ptyIdsByLeafId ?? {}
  for (const [leafId, ptyId] of Object.entries(ptyIdsByLeafId)) {
    if (isQueuedPaneRestartReady(state, pending[ptyId], makePaneKey(tabId, leafId))) {
      ready.push(ptyId)
    }
  }
  return ready
}

/** Whether `ptyId`'s queued restart can run against the store as it is now. */
export function isAccountRestartReady(
  state: AppState,
  tabId: string,
  leafId: string,
  ptyId: string
): boolean {
  const queued = state.pendingPaneAccountRestarts[ptyId]
  return queued === 'codex' || isQueuedPaneRestartReady(state, queued, makePaneKey(tabId, leafId))
}

function isQueuedPaneRestartReady(
  state: AppState,
  queued: AccountRestartAgent | undefined,
  paneKey: string
): boolean {
  if (queued === 'claude') {
    return !isClaudePaneMidTurn(state, paneKey)
  }
  return queued === 'antigravity'
}
