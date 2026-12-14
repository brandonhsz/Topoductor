import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { exchangeRemotePairingTicket } from '../../../shared/remote-runtime/pairing/remote-pairing-ticket-exchange'
import { sendRemoteRuntimeRequestOnSocket } from '../../../shared/remote-runtime/requests/remote-runtime-request-socket'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type { RuntimeRpcResponse } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeClientError } from '../connection/types'
import {
  deviceApprovalRefusalMessage,
  readDeviceApprovalRefusal
} from '../../../shared/remote-runtime/pairing/device-approval-contract'

const APPROVAL_POLL_MS = 3_000

// `environment add` works offline; a short probe keeps an unreachable host from stalling it.
const STATUS_PROBE_TIMEOUT_MS = 5_000

function pairingCodeRefused(): RuntimeClientError {
  return new RuntimeClientError(
    'unauthorized',
    'The host refused this pairing code. It may have expired or already been used by another device. Show a new pairing code on the host (`topo pair`, or Settings → Remote Topo Servers in Topo) and run `topo environment add` again.'
  )
}

/** Best effort: the pairing code to save, exchanged for a token only this machine holds when the host supports it. */
export async function exchangeCliPairingCode(
  pairingCode: string,
  send: typeof sendRemoteRuntimeRequestOnSocket = sendRemoteRuntimeRequestOnSocket,
  options: { pollMs?: number; onWaiting?: (message: string) => void } = {}
): Promise<string> {
  const offer = parsePairingCode(pairingCode)
  if (!offer) {
    // The store reports the invalid code.
    return pairingCode
  }
  // A phone's pairing is the phone app's alone; the host takes its calls as the person's.
  if (offer.scope === 'mobile') {
    throw new RuntimeClientError(
      'invalid_argument',
      'This link grants mobile-only access. Generate a link for another Topo client.'
    )
  }
  let announced = false
  for (;;) {
    const status = await probeHostStatus(offer, pairingCode, send)
    if (typeof status === 'string') {
      return status
    }
    const approval = status.ok ? null : readDeviceApprovalRefusal(status.error)
    if (!approval) {
      return status.ok
        ? exchangeRemotePairingTicket({
            pairingCode,
            offer,
            hostCapabilities: status.result.capabilities,
            send
          })
        : pairingCode
    }
    if (approval.state !== 'pending') {
      throw new RuntimeClientError(
        `device_approval_${approval.state}`,
        deviceApprovalRefusalMessage(approval)
      )
    }
    if (!announced) {
      announced = true
      ;(options.onWaiting ?? ((message) => process.stderr.write(`${message}\n`)))(
        `${deviceApprovalRefusalMessage(approval)} Approve it there with \`topo pair approve ${approval.approvalCode}\` or in Settings.`
      )
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? APPROVAL_POLL_MS))
  }
}

/** The host's status reply, or the code to save unchanged when the host could not answer. */
async function probeHostStatus(
  offer: NonNullable<ReturnType<typeof parsePairingCode>>,
  pairingCode: string,
  send: typeof sendRemoteRuntimeRequestOnSocket
): Promise<RuntimeRpcResponse<RuntimeStatus> | string> {
  let status: RuntimeRpcResponse<RuntimeStatus>
  try {
    status = await send<RuntimeStatus>(
      pairedRuntimeConnectionFromOffer(offer),
      'status.get',
      undefined,
      STATUS_PROBE_TIMEOUT_MS,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    )
  } catch (error) {
    // A reachable host that refuses the code: saving it would only fail later.
    if (error instanceof RemoteRuntimeClientError && error.code === 'unauthorized') {
      throw pairingCodeRefused()
    }
    return pairingCode
  }
  if (!status.ok && status.error.code === 'unauthorized') {
    throw pairingCodeRefused()
  }
  return status
}
