import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { refusesPaneResume } from '../../agent-hooks/server/panes/pane-agent-identity'
import { canMoveReplacementCodexAccount } from '../../ipc/pty/host-env/codex-restart-runtime'
import {
  startWindowsCodexPaneMove,
  type WindowsCodexPaneMove
} from '../../ipc/pty/host-env/windows-codex-pane-move'
import { parsePaneKey } from '#shared/workspace-layout/stable-pane-id'
import { launchStatement } from '../terminal/launch/launch-evidence'
import type { WindowLayoutCommand } from '../terminal/layout/runtime-layout-apply'
import type { RuntimePtyWorktreeRecord } from '../terminal/records/runtime-terminal-state-records'
import type { PaneRestarts, PaneRestartsDeps } from './pane-restarts-contract'
import { isPaneLocalHookRow } from './projection/hook-row-pane-resume-record'

type ReplacedPaneStop = NonNullable<ReturnType<PaneRestarts['replacedPaneStopOf']>>
type PreKillResume = NonNullable<ReplacedPaneStop['preKillResume']>

/** The stops that make way for a layout command's new terminal, and what each stopped pane restarts from. */
export class ReplacedPaneStops {
  /** Pre-kill restart facts per command, so a refused write leaves nothing behind. */
  private readonly factsByCommand = new WeakMap<WindowLayoutCommand, ReplacedPaneStop>()
  /** Windows Restarts whose Codex proved, before the stop, that its thread can change homes. */
  private readonly windowsCodexMoves = new WeakMap<WindowLayoutCommand, WindowsCodexPaneMove>()

  constructor(
    private readonly deps: Pick<
      PaneRestartsDeps,
      'host' | 'records' | 'ptyHost' | 'sessions' | 'agents' | 'restoredPanes' | 'recovery'
    >
  ) {}

  get(command: WindowLayoutCommand): ReplacedPaneStop | undefined {
    const facts = this.factsByCommand.get(command)
    const windowsCodexMove = this.windowsCodexMoves.get(command)
    return facts?.replacesCodexPtyId && windowsCodexMove ? { ...facts, windowsCodexMove } : facts
  }

  /** Windows only: the writer-lock check a Codex Restart needs before its stop. Undefined, not a
   *  settled promise, for every other command, which must keep its ordering. */
  proveCodexAccountMove(command: WindowLayoutCommand): Promise<void> | undefined {
    const prepare = this.deps.ptyHost.ptyController?.prepareCodexAccountRestart
    if (canMoveReplacementCodexAccount() || command.type !== 'restartPane' || !prepare) {
      return undefined
    }
    const pane = parsePaneKey(command.paneKey)
    const ptyId =
      pane && this.deps.restoredPanes.storedPaneBinding({ worktreeId: command.workspace, ...pane })
    const pty = ptyId ? this.deps.records.ptysById.get(ptyId) : undefined
    if (!ptyId || !pty?.connected || pty.connectionId !== null || pty.isWsl) {
      return undefined
    }
    const identity = this.paneIdentity(pty.worktreeId, command.paneKey)
    const providerSession =
      identity?.status.agentType === 'codex' ? identity.status.providerSession : undefined
    if (!providerSession) {
      return undefined
    }
    return startWindowsCodexPaneMove(prepare, {
      paneKey: command.paneKey,
      ptyId,
      providerSession
    }).then((move) => {
      if (move) {
        this.windowsCodexMoves.set(command, move)
      }
    })
  }

  /** Call the result once with whether the stop landed. A Restart of a local terminal holds the
   *  pane's worker from the stop on, keyed to this process; a Codex one's replacement waits for its exit. */
  mark(command: WindowLayoutCommand, ptyId: string): (stopped: boolean) => void {
    const { records } = this.deps
    const pty = records.ptysById.get(ptyId)
    // 'replaced': a late exit must leave the pane for the start that replaces this terminal.
    const settleStop = records.intentionalPtyStops.mark(
      ptyId,
      'replaced',
      pty?.incarnationId ?? null
    )
    const restartedPaneKey = command.type === 'restartPane' ? command.paneKey : undefined
    // Local only, as a resuming replacement's exit holds its worker and Codex homes are this host's.
    const isLocal = pty?.connectionId === null
    const releaseWorker =
      isLocal && restartedPaneKey ? this.holdWorker(pty, restartedPaneKey) : undefined
    // Read before the kill, whose exit clears the pane's hook rows.
    const restartFacts =
      pty && restartedPaneKey !== undefined
        ? this.captureBeforeKill(command, pty, restartedPaneKey, isLocal)
        : undefined
    return (stopped) => {
      if (!stopped) {
        releaseWorker?.()
      } else if (restartFacts) {
        this.factsByCommand.set(command, restartFacts)
      }
      settleStop(stopped)
    }
  }

  private holdWorker(pty: RuntimePtyWorktreeRecord, paneKey: string) {
    return pty.incarnationId
      ? this.deps.recovery().holdWorkerAcrossRestart(pty, pty.incarnationId, paneKey)
      : undefined
  }

  private captureBeforeKill(
    command: WindowLayoutCommand,
    pty: RuntimePtyWorktreeRecord,
    paneKey: string,
    isLocalRestart: boolean
  ): ReplacedPaneStop | undefined {
    const identity = this.paneIdentity(pty.worktreeId, paneKey)
    if (refusesPaneResume(identity)) {
      // Preserve refusal across PTY teardown so fallbackLaunchAgent cannot resurrect a user-ended agent.
      return { preKillResume: { refused: true } }
    }
    const isCodex = identity?.status.agentType === 'codex'
    const windowsMove = this.windowsCodexMoves.get(command)
    // A terminal or thread the pane changed to since the Windows check was never proven.
    const movesCodexAccount =
      isLocalRestart &&
      isCodex &&
      (canMoveReplacementCodexAccount() ||
        (windowsMove?.ptyId === pty.ptyId &&
          windowsMove.threadId === identity.status.providerSession?.id))
    const preKillResume = this.captureResume(pty, paneKey)
    if (!movesCodexAccount && !preKillResume) {
      return undefined
    }
    return {
      ...(movesCodexAccount ? { replacesCodexPtyId: pty.ptyId } : {}),
      ...(preKillResume ? { preKillResume } : {})
    }
  }

  private paneIdentity(worktreeId: string, paneKey: string) {
    const saved =
      this.deps.sessions.getWorkspaceSessionForWorktree(worktreeId)
        ?.sleepingAgentSessionsByPaneKey?.[paneKey]
    return this.deps.agents.readPaneAgentIdentity(paneKey, saved)
  }

  private captureResume(pty: RuntimePtyWorktreeRecord, paneKey: string): PreKillResume | undefined {
    const rows = (this.deps.host.inputs.getAgentProviderSessionRowsForPane?.(paneKey) ?? []).filter(
      (row) =>
        !row.paneSleep &&
        row.providerSession !== undefined &&
        isPaneLocalHookRow(row, pty.worktreeId)
    )
    const latest = latestRow(rows)
    if (!latest) {
      return undefined
    }
    const { agentType: agent, providerSession } = latest
    const config = providerSession && launchStatement(pty, agent)
    return config ? { rows, launchConfig: { agent, providerSession, config } } : { rows }
  }
}

function latestRow(rows: readonly AgentStatusIpcPayload[]): AgentStatusIpcPayload | null {
  return rows.reduce<AgentStatusIpcPayload | null>(
    (latest, row) => (!latest || row.receivedAt > latest.receivedAt ? row : latest),
    null
  )
}
