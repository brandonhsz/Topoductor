/**
 * The stop half of restarting an idle topod in place: under the host lock, recount with terminal
 * admission closed, and stop only at zero terminals, retiring the idle daemon with it. The caller
 * wakes the slot again over its own transport (an SSH restart, or a WSL host relaunch).
 */
import { randomUUID } from 'node:crypto'
import {
  withTopodActivationLock,
  type TopodActivationLockControl
} from '../activation/topod-activation-lock'
import { readTopodActivationRecord } from '../activation/topod-activation-record-store'
import { runFencedStop, type updateTerminalCounts } from '../activation/topod-fenced-stop'
import type { TopodTerminalCensus } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type { TopodSlotOptions } from '../activation/topod-recovery-slot'
import {
<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
  createTopodManagedStopRequest,
  readRemoteTopodManagedStopTarget
} from './topod-managed-remote-stop'
import { stopIncumbentBehindTerminalBarrier } from './topod-rollback-terminal-barrier'
=======
  createOrcadManagedStopRequest,
  readRemoteOrcadManagedStopTarget
} from './orcad-managed-remote-stop'
import { stopIncumbentBehindTerminalBarrier } from './orcad-rollback-terminal-barrier'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

const stopTranslate = () => getRuntimeDesktopSurface().translateNotification ?? englishTranslate
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts

export type TopodIdleRestartStop =
  | { state: 'retired'; version: string }
  /** The surviving daemon still spawns terminals with old attribution. */
  | { state: 'daemon-kept'; version: string; reason: string }
  /** Serving or possibly stopping; do not start another instance. */
  | { state: 'kept'; reason: string; mayBeStopping?: true }
  | { state: 'terminals-running'; liveSessions: number | null; liveRelays?: number | null }

type RestartCounts = Pick<
  ReturnType<typeof updateTerminalCounts>,
  'recountCensus' | 'releaseIncumbentAdmission'
> & {
  /** Other live work on the fenced recount that keeps the server serving, as the kept reason. */
  refuseOtherWork?: (census: TopodTerminalCensus) => string | null
}

/** Stops the active topod only if a fenced recount proves zero terminals. */
export async function stopIdleTopodForRestart(
  slot: TopodSlotOptions,
  counts: RestartCounts
): Promise<TopodIdleRestartStop> {
  return await withTopodActivationLock(
    slot,
    (lock) => recountThenStop(slot, lock, counts),
<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
    (): TopodIdleRestartStop => ({
      state: 'kept',
      reason: 'An update, rollback or recovery holds this host; try again when it finishes.'
    })
=======
    (): OrcadIdleRestartStop => {
      const translate = stopTranslate()
      return {
        state: 'kept',
        reason: translate(
          'settings.recoverServer.errors.busy',
          'An update, rollback or recovery holds this host; try again when it finishes.'
        )
      }
    }
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts
  )
}

/** Only the host lock holder may close/reopen admission, preserving other runs' fences. */
async function recountThenStop(
  slot: TopodSlotOptions,
  lock: TopodActivationLockControl,
  counts: RestartCounts
): Promise<TopodIdleRestartStop> {
  // Check the slot under the lock before asking that same runtime for a fence.
  const active = (await readTopodActivationRecord(slot)).active
  if (!active) {
<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
    return { state: 'kept', reason: 'This host has no activated Topo server.' }
=======
    const translate = stopTranslate()
    return {
      state: 'kept',
      reason: translate(
        'settings.recoverServer.errors.noActivatedServer',
        'This host has no activated Orca server.'
      )
    }
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts
  }
  const target = await readRemoteTopodManagedStopTarget(slot, active)
  if (target.state === 'refused') {
    return { state: 'kept', reason: target.reason }
  }
  const transactionId = randomUUID()
  const fenced = await runFencedStop({
    ...counts,
    admissionFenceId: target.fencedManagedStop ? transactionId : undefined,
    now: Date.now,
    refuse: (census): TopodIdleRestartStop | null => {
      if (census.liveSessions !== 0) {
        return {
          state: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const translate = stopTranslate()
      const otherWork =
        counts.refuseOtherWork?.(census) ??
        ((census.chatSessions ?? 0) > 0
          ? translate(
              'settings.recoverServer.errors.chatsRunning',
              'Chats are running on this server. Close them before restarting it.'
            )
          : target.fencedManagedStop && census.chatSessions !== 0
<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
            ? 'Topo could not verify that the server has no running chats. Retry when the host answers.'
            : null)
      return otherWork === null ? null : { state: 'kept', reason: otherWork }
    },
    stale: (): TopodIdleRestartStop => STALE_COUNT,
=======
            ? translate(
                'settings.recoverServer.errors.unverifiedRunningChats',
                'Orca could not verify that the server has no running chats. Retry when the host answers.'
              )
            : null)
      return otherWork === null ? null : { state: 'kept', reason: otherWork }
    },
    stale: (): OrcadIdleRestartStop => staleCountResult(),
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts
    stop: (stillFenced, deadline) =>
      stopRetiringIdleDaemon(
        slot,
        lock,
        createTopodManagedStopRequest(target.context, transactionId, deadline),
        stillFenced
      ),
    // Woken servers start with admission open; only unsent stops need reopening.
    stopMayHaveBeenSent: (outcome) =>
      outcome.state === 'retired' ||
      outcome.state === 'daemon-kept' ||
      (outcome.state === 'kept' && outcome.mayBeStopping === true)
  })
  return 'refused' in fenced ? fenced.refused : fenced.stopped
}

<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
const STALE_COUNT: TopodIdleRestartStop = {
  state: 'kept',
  reason: 'The terminal count went stale before the stop. Restart again.'
=======
function staleCountResult(): OrcadIdleRestartStop {
  const translate = stopTranslate()
  return {
    state: 'kept',
    reason: translate(
      'settings.recoverServer.errors.terminalCountStale',
      'The terminal count went stale before the stop. Restart again.'
    )
  }
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts
}

async function stopRetiringIdleDaemon(
  slot: TopodSlotOptions,
  lock: TopodActivationLockControl,
  request: ReturnType<typeof createTopodManagedStopRequest>,
  stillFenced: () => boolean
): Promise<TopodIdleRestartStop> {
  const barrier = await stopIncumbentBehindTerminalBarrier(slot, request, stillFenced)
  switch (barrier.state) {
    case 'retired':
      return { state: 'retired', version: request.version }
    case 'unproven': {
      const translate = stopTranslate()
      return {
        state: 'daemon-kept',
        version: request.version,
<<<<<<< HEAD:src/main/managed-server/lifecycle/topod-idle-restart-stop.ts
        reason:
          'This host’s Topo server restarted, but its terminal daemon kept running because a terminal ' +
          'was open at the stop, so terminals may still lack local network access.'
=======
        reason: translate(
          'settings.recoverServer.errors.daemonKeptRunning',
          'This host’s Orca server restarted, but its terminal daemon kept running because a terminal was open at the stop, so terminals may still lack local network access.'
        )
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab:src/main/managed-server/lifecycle/orcad-idle-restart-stop.ts
      }
    }
    case 'unsettled':
      // Recovery must retain the fence while topod may still be stopping.
      lock.retain()
      return { state: 'kept', reason: barrier.reason, mayBeStopping: true }
    case 'withdrawn':
      return { state: 'kept', reason: barrier.reason }
  }
}
