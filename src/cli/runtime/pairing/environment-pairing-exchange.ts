import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { sendRemoteRuntimeRequestOnSocket } from '../../../shared/remote-runtime/requests/remote-runtime-request-socket'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import type { RuntimeRpcResponse } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { assertRuntimeCompatible } from '../connection/remote-runtime-compat-gate'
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

function mobileOnlyLink(): RuntimeClientError {
  return new RuntimeClientError(
    'invalid_argument',
    'This link grants mobile-only access. Generate a link for another Topo client.'
  )
}

/** Best effort: the host's capabilities for a later ticket exchange, or null when it can't be reached. */
export async function probeCliPairingCode(
  pairingCode: string,
  send: typeof sendRemoteRuntimeRequestOnSocket = sendRemoteRuntimeRequestOnSocket,
  options: { pollMs?: number; onWaiting?: (message: string) => void } = {}
): Promise<{
  offer: PairingOffer
  capabilities: readonly string[] | undefined
  runtimeId: string
  hostPlatform?: NodeJS.Platform
} | null> {
  const offer = parsePairingCode(pairingCode)
  if (!offer) {
    // The store reports the invalid code.
    return null
  }
  // A phone's pairing is the phone app's alone; the host takes its calls as the person's.
  if (offer.scope === 'mobile') {
    throw mobileOnlyLink()
  }
  let announced = false
  for (;;) {
    const status = await probeHostStatus(offer, send)
    if (!status) {
      return null
    }
    const approval = status.ok ? null : readDeviceApprovalRefusal(status.error)
    if (!approval) {
      return status.ok ? probedHost(offer, status.result) : null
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

function probedHost(
  offer: PairingOffer,
  result: RuntimeStatus | null | undefined
): Awaited<ReturnType<typeof probeCliPairingCode>> {
  if (typeof result !== 'object' || result === null) {
    return null
  }
  // Older codes may omit the scope; the host's answer names it.
  if (result.deviceScope === 'mobile') {
    throw mobileOnlyLink()
  }
  if (typeof result.runtimeId !== 'string' || result.runtimeId.length === 0) {
    return null
  }
  assertRuntimeCompatible(result, 'the server')
  return {
    offer,
    capabilities: result.capabilities,
    runtimeId: result.runtimeId,
    hostPlatform: result.hostPlatform
  }
}

/** The host's status reply, or null when the host could not answer. */
async function probeHostStatus(
  offer: PairingOffer,
  send: typeof sendRemoteRuntimeRequestOnSocket
): Promise<RuntimeRpcResponse<RuntimeStatus> | null> {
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
    return null
  }
  if (!status.ok && status.error.code === 'unauthorized') {
    throw pairingCodeRefused()
  }
  return status
}
