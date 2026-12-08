// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { TopodActivationRecord } from '../activation/topod-activation-record'
import {
  readTopodActivationRecord,
  writeTopodActivationRecord
} from '../activation/topod-activation-record-store'
import { sameTopodActivationRecord } from '../activation/topod-activation-transaction'
import { writeTopodActivationTransaction } from '../activation/topod-activation-transaction-store'
import { withTopodActivationLock } from '../activation/topod-activation-lock'
import { topodActivationFenceRefusal } from '../activation/topod-activation-fence-hold'
import { runFencedStop } from '../activation/topod-fenced-stop'
import {
  committedTopodDecommissionRecord,
  createTopodDecommissionTransaction,
  withTopodDecommissionProcessExited,
  withTopodDecommissionStopDispatched
} from '../lifecycle/topod-decommission-transaction'
import {
  createTopodManagedStopRequest,
  readRemoteTopodManagedStopTarget
} from '../lifecycle/topod-managed-remote-stop'
import { settleTopodDecommissionStop } from '../lifecycle/topod-decommission-stop'
import type { TopodSlotOptions } from '../activation/topod-recovery-slot'
import type { TopodDecommissionResult } from '../../../shared/remote-runtime/topod-lifecycle/topod-decommission'
import {
  describeTopodLiveWork,
  TOPOD_UPDATE_ADMISSION_FENCE_MS,
  type TopodTerminalCensus
} from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type { TopodTerminalCensusRequestOptions } from '../lifecycle/topod-terminal-census-client'

type TopodDecommissionOptions = TopodSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: TopodActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: TopodTerminalCensus
  fencedCensus?: (options: TopodTerminalCensusRequestOptions) => Promise<TopodTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<TopodDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: TopodTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'topod_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'topod_decommission_terminals_running',
      `This host still has ${describeTopodLiveWork(census.liveSessions, census.liveRelays)}. ` +
        'Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteTopod(
  options: TopodDecommissionOptions
): Promise<TopodDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withTopodActivationLock(
    options,
    async (lock) => {
      const record = await readTopodActivationRecord(options)
      if (!sameTopodActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'topod_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'topod_decommission_nothing_active',
          'No topod version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteTopodManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createTopodDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeTopodActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'topod_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createTopodManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withTopodDecommissionStopDispatched(prepared, stopRequest, now())
        await writeTopodActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleTopodDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: TOPOD_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(settlement.verdict, 'topod_decommission_stop_withdrawn', settlement.reason)
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(settlement.verdict, 'topod_decommission_stop_unsettled', settlement.reason)
      }
      transaction = withTopodDecommissionProcessExited(transaction, now())
      await writeTopodActivationTransaction(options, transaction)
      await writeTopodActivationRecord(options, committedTopodDecommissionRecord(transaction))
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await topodActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: TopodTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'topod_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'topod_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}
