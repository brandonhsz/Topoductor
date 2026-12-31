import {
  hostAnsweredStatusProbe,
  hostStatusProbe,
  readPairingCandidateStatus
} from '../transport/connection/host-status-probe-operations'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import type { HostStatusReply } from '../transport/hosts/host-status-reply-schema'
import { PairedE2EEAuthenticationError } from '#shared/remote-runtime/relay/client/paired-e2ee-v2-physical-channel'
import { AUTH_REJECTED } from '../transport/rpc/rpc-client-authentication-retry'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import { isExplicitCredentialRejection } from '../transport/relay/relay-credential-eligibility'
import {
  readDeviceApprovalRefusal,
  type DeviceApprovalRefusal
} from '../../../src/shared/remote-runtime/pairing/device-approval-contract'

/** The desktop refused the scanned code: it expired or a newer code replaced it. */
export class PairingCodeRejectedError extends Error {
  constructor() {
    super('desktop rejected the pairing code')
  }
}

// Relay and direct report a refused credential differently; old desktops use the same signals.
function isRefusedError(error: unknown): boolean {
  return (
    error instanceof PairedE2EEAuthenticationError ||
    (error instanceof Error && error.message === AUTH_REJECTED)
  )
}

function isRefusedReply(reply: RpcResponse): boolean {
  return !reply.ok && reply.error.code === 'unauthorized'
}

/** The desktop holds this phone until someone there approves it; `candidate` stays connected. */
export class PairingApprovalPendingError extends Error {
  constructor(
    readonly candidate: PairingCandidate,
    readonly approval: DeviceApprovalRefusal
  ) {
    super('desktop requires approval for this phone')
  }
}

/** The desktop denied this phone, or nobody approved it in time. */
export class PairingApprovalRefusedError extends Error {
  constructor(readonly approval: DeviceApprovalRefusal) {
    super(`desktop approval ${approval.state}`)
  }
}

export function approvalRefusalOfReply(reply: RpcResponse): DeviceApprovalRefusal | null {
  return reply.ok ? null : readDeviceApprovalRefusal(reply.error)
}

export type PairingCandidatePath = 'direct' | 'relay'

export type PairingCandidate = {
  path: PairingCandidatePath
  client: PairingCandidateClient
}

export type PairingCandidateWinner = PairingCandidate & {
  status: HostStatusReply | null
}

// The relay refuses a used code at once. A direct route gets this long to show the code still works.
const DIRECT_AFTER_REFUSAL_MS = 8_000

export function racePairingCandidates(
  candidates: readonly PairingCandidate[]
): Promise<PairingCandidateWinner> {
  return new Promise((resolve, reject) => {
    const successes: PairingCandidateWinner[] = []
    let failures = 0
    let codeRejected = false
    let awaitingApproval: PairingApprovalPendingError | null = null
    let approvalRefused: PairingApprovalRefusedError | null = null
    let relayRefused = false
    let settled = false
    let lastWait: ReturnType<typeof setTimeout> | null = null
    let selectionQueued = false
    for (const candidate of candidates) {
      void hostStatusProbe.request(candidate.client).then(
        (reply) => {
          if (!hostAnsweredStatusProbe(reply)) {
            failures++
            codeRejected ||= isRefusedReply(reply)
            const approval = approvalRefusalOfReply(reply)
            if (approval?.state === 'pending') {
              awaitingApproval ??= new PairingApprovalPendingError(candidate, approval)
            } else if (approval) {
              approvalRefused ??= new PairingApprovalRefusedError(approval)
            }
            rejectIfFinished()
            return
          }
          successes.push({ ...candidate, status: readPairingCandidateStatus(reply) })
          if (selectionQueued) {
            return
          }
          selectionQueued = true
          // Why: defer one microtask so simultaneous successes are visible and
          // direct deterministically wins the exact tie regardless of callback order.
          queueMicrotask(() => {
            if (settled) {
              return
            }
            settled = true
            clearLastWait()
            const winner = successes.find(({ path }) => path === 'direct') ?? successes[0]!
            for (const loser of candidates) {
              if (loser.client !== winner.client) {
                loser.client.close()
              }
            }
            resolve(winner)
          })
        },
        (error: unknown) => {
          failures++
          codeRejected ||= isRefusedError(error)
          relayRefused ||= isExplicitCredentialRejection(error)
          rejectIfFinished()
          if (relayRefused && !settled) {
            lastWait ??= setTimeout(giveUp, DIRECT_AFTER_REFUSAL_MS)
          }
        }
      )
    }

    function clearLastWait(): void {
      if (lastWait !== null) {
        clearTimeout(lastWait)
      }
    }

    function rejectIfFinished(): void {
      if (failures === candidates.length) {
        giveUp()
      }
    }

    function giveUp(): void {
      if (!settled && successes.length === 0) {
        settled = true
        clearLastWait()
        reject(
          awaitingApproval ??
            approvalRefused ??
            (codeRejected
              ? new PairingCodeRejectedError()
              : new Error('direct and relay pairing paths both failed'))
        )
      }
    }
  })
}
