// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteTopodManagedStop,
  completeRemoteTopodManagedStop,
  TopodManagedStopDispatchExpiredError
} from './topod-managed-remote-stop'
import type { TopodSlotOptions } from '../activation/topod-recovery-slot'
import type {
  TopodDaemonRetirementVerdict,
  TopodManagedStopRequest
} from '../../../shared/remote-runtime/topod-lifecycle/topod-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type TopodDecommissionStopSettlement =
  | { state: 'exited'; retirement: TopodDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleTopodDecommissionStop(
  options: TopodSlotOptions,
  request: TopodManagedStopRequest,
  stillFenced?: () => boolean
): Promise<TopodDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteTopodManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `topod ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof TopodManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteTopodManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; topod keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} topod already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedTopodStop(
  options: TopodSlotOptions,
  request: TopodManagedStopRequest
): Promise<TopodDecommissionStopSettlement> {
  const cancellation = await cancelRemoteTopodManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleTopodDecommissionStop(options, request)
}
