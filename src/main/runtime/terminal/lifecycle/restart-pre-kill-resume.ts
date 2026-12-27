import { launchStatement } from '../launch/launch-evidence'
import { isPaneLocalHookRow } from '../../session-lifecycle/projection/hook-row-pane-resume-record'
import type { AgentStatusIpcPayload } from '../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { RuntimePtyWorktreeRecord } from '../records/runtime-terminal-state-records'
import type { PreKillPaneResume } from '../recovery/restored-pane-start'
import {
  refusesPaneResume,
  type PaneAgentIdentity
} from '../../../agent-hooks/server/panes/pane-agent-identity'

/** The pane's local hook rows and launch config, read before a Restart's kill clears them. */
function capturePreKillPaneResume(
  pty: RuntimePtyWorktreeRecord,
  paneRows: readonly AgentStatusIpcPayload[]
): PreKillPaneResume | undefined {
  const rows = paneRows.filter(
    (row) =>
      !row.paneSleep && row.providerSession !== undefined && isPaneLocalHookRow(row, pty.worktreeId)
  )
  if (rows.length === 0) {
    return undefined
  }
  const latestRow = rows.reduce((latest, candidate) =>
    candidate.receivedAt > latest.receivedAt ? candidate : latest
  )
  const config = latestRow.providerSession
    ? (launchStatement(pty, latestRow.agentType) ?? undefined)
    : undefined
  return {
    rows,
    ...(config && latestRow.providerSession
      ? {
          launchConfig: {
            agent: latestRow.agentType,
            providerSession: latestRow.providerSession,
            config
          }
        }
      : {})
  }
}

export type RestartPreKillFacts = {
  replacesCodexPtyId?: string
  preKillResume?: PreKillPaneResume
}

/** Snapshot resume facts before kill clears live hook rows for the pane. */
export function captureRestartPreKillFacts(
  pty: RuntimePtyWorktreeRecord,
  identity: PaneAgentIdentity | null | undefined,
  paneRows: readonly AgentStatusIpcPayload[],
  movesCodexAccountOf: (identity: PaneAgentIdentity | null | undefined) => boolean
): RestartPreKillFacts | undefined {
  if (refusesPaneResume(identity)) {
    // Preserve refusal across PTY teardown so fallbackLaunchAgent cannot resurrect a user-ended agent.
    return { preKillResume: { refused: true } }
  }
  const movesCodexAccount = movesCodexAccountOf(identity)
  const preKillResume = capturePreKillPaneResume(pty, paneRows)
  if (!movesCodexAccount && !preKillResume) {
    return undefined
  }
  return {
    ...(movesCodexAccount ? { replacesCodexPtyId: pty.ptyId } : {}),
    ...(preKillResume ? { preKillResume } : {})
  }
}
