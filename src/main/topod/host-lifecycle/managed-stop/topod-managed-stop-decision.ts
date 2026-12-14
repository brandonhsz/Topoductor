// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  TopodManagedStopDecisionSchema,
  TopodManagedStopRequestSchema,
  type TopodManagedStopDecision,
  type TopodManagedStopRequest
} from '../../../../shared/remote-runtime/topod-lifecycle/topod-stop-request'
import { topodStopReceiptPath, readTopodStopReceipt } from './topod-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type TopodManagedStopDecisionValue = TopodManagedStopDecision['decision']

export function readTopodManagedStopDecision(
  request: TopodManagedStopRequest
): TopodManagedStopDecisionValue | null {
  return readTopodStopReceipt(request, 'decision', TopodManagedStopDecisionSchema)?.decision ?? null
}

export function claimTopodManagedStopDecision(
  input: TopodManagedStopRequest,
  decision: TopodManagedStopDecisionValue
): TopodManagedStopDecisionValue
export function claimTopodManagedStopDecision(
  input: TopodManagedStopRequest,
  decision: TopodManagedStopDecisionValue,
  mayClaim: () => boolean
): TopodManagedStopDecisionValue | null
export function claimTopodManagedStopDecision(
  input: TopodManagedStopRequest,
  decision: TopodManagedStopDecisionValue,
  mayClaim?: () => boolean
): TopodManagedStopDecisionValue | null {
  const request = TopodManagedStopRequestSchema.parse(input)
  const path = topodStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: TopodManagedStopDecision = {
    schemaVersion: 1,
    kind: 'topod_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('topod_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readTopodManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('topod_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[topod] could not remove staged managed-stop decision:', error)
    }
  }
}
