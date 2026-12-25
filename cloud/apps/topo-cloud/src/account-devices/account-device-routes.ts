// Every device signed in to one account links to the others with no pairing step: each polls here,
// hosts answer offer requests with a Relay invite sealed to the requester's key, and the cloud only
// carries the sealed offers and the account's word on which device keys belong to it.
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { wakeConnectorHosts } from '../connector/connector-wake'
import { z } from 'zod'
import { MACHINE_ID } from '../auth/desktop-auth-routes'
import { requireMachineBoundCaller } from '../auth/machine-bound-caller'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { accountDevicePollPacing } from './account-device-poll-pacing'
import {
  deliveredOffers,
  findDevice,
  leaseOfferRequests,
  listDevices,
  recentlyRevoked,
  recordOfferResults,
  requestOffer,
  revokeDevice,
  touchDevice,
  upsertDevice,
  type AccountDevice
} from './account-device-store'

// Canonical padded base64 of 32 bytes: X25519 and Ed25519 public keys.
const KEY_32 = z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
const RELAY_HOST_ID = z.string().regex(/^[A-Za-z0-9_-]{16}$/)
const REQUEST_ID = z.string().min(1).max(160)

/** The desktop's deriveRelayHostId: a host can't advertise a Relay id its key doesn't hash to. */
export function relayHostIdFor(publicKeyB64: string): string {
  return createHash('sha256')
    .update(Buffer.from(publicKeyB64, 'base64'))
    .digest('base64url')
    .slice(0, 16)
}

const PollBody = z
  .object({
    v: z.literal(1),
    machineId: MACHINE_ID,
    kind: z.enum(['desktop', 'server', 'mobile']),
    label: z.string().min(1).max(200),
    platform: z.string().max(40),
    topoVersion: z.string().max(64),
    devicePublicKey: KEY_32,
    sealPublicKey: KEY_32,
    host: z.object({ publicKey: KEY_32, relayHostId: RELAY_HOST_ID }).optional(),
    hold: z.boolean().optional()
  })
  .refine((body) => body.kind !== 'mobile' || body.host === undefined, {
    message: 'mobile devices are not hosts'
  })

type PublicDevice = Omit<AccountDevice, 'sealPublicKey'> & { self: boolean }

function publicDevice(device: AccountDevice, selfMachineId: string): PublicDevice {
  const { sealPublicKey: _seal, ...rest } = device
  return { ...rest, self: device.machineId === selfMachineId }
}

/** POST /v1/account-devices/poll: registers the caller and answers what it has to do. */
export async function pollAccountDevices(request: Request) {
  const body = await readJsonBody(request, PollBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  if (body.host && relayHostIdFor(body.host.publicKey) !== body.host.relayHostId) {
    throw new HttpError(400, 'relay_host_id_mismatch')
  }
  const { v: _v, hold, ...descriptor } = body
  const isNew = await upsertDevice(caller.userId, descriptor)
  const isHost = body.host !== undefined
  const pacing = accountDevicePollPacing()
  const holdMs = hold === false ? 0 : pacing.holdMs
  const checkMs = Math.max(50, Math.min(1_000, holdMs || 1_000))
  const started = Date.now()
  let requests = isHost ? await leaseOfferRequests(caller.userId, body.machineId) : []
  while (requests.length === 0 && isHost && !request.signal.aborted) {
    const left = holdMs - (Date.now() - started)
    if (left <= 0) {
      break
    }
    await sleep(Math.min(checkMs, left))
    requests = await leaseOfferRequests(caller.userId, body.machineId)
  }
  const serverNow = Date.now()
  // upsertDevice stamped last_seen_at already; only a poll that waited needs it again.
  if (serverNow - started >= 1_000) {
    await touchDevice(caller.userId, body.machineId, serverNow)
  }
  const devices = await listDevices(caller.userId, serverNow)
  const self = devices.find((device) => device.machineId === body.machineId)
  const revoked = recentlyRevoked(devices, serverNow)
  const { offers, awaiting } = self
    ? await deliveredOffers(caller.userId, self, serverNow)
    : { offers: [], awaiting: false }
  if (isNew) {
    // The account's other devices, maybe polling slowly while alone, learn of this one now.
    await wakeConnectorHosts(
      devices
        .filter((device) => device.machineId !== body.machineId && device.revokedAt === null)
        .map((device) => ({ userId: caller.userId, machineId: device.machineId }))
    )
  }
  const pauseMs = awaiting ? pacing.awaitingPauseMs : pacing.pauseMs
  return {
    v: 1,
    serverNow,
    devices: devices.map((device) => publicDevice(device, body.machineId)),
    requests,
    offers,
    revokedKeys: revoked.keys,
    revokedMachineIds: revoked.machineIds,
    ...(requests.length === 0 && pauseMs > 0 ? { pausedForMs: pauseMs } : {})
  }
}

const OfferRequestBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  hostMachineId: MACHINE_ID
})

/** POST /v1/account-devices/offer-requests: asks one of the account's hosts for a Relay offer. */
export async function requestAccountDeviceOffer(request: Request) {
  const body = await readJsonBody(request, OfferRequestBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  if (body.hostMachineId === body.machineId) {
    throw new HttpError(400, 'self_request')
  }
  const requester = await findDevice(caller.userId, body.machineId)
  if (!requester || requester.revokedAt !== null) {
    throw new HttpError(409, 'device_unregistered')
  }
  const host = await findDevice(caller.userId, body.hostMachineId)
  if (!host || host.revokedAt !== null) {
    throw new HttpError(404, 'host_unknown')
  }
  if (!host.host) {
    throw new HttpError(409, 'not_a_host')
  }
  return { v: 1, requestId: await requestOffer(caller.userId, host, requester), hostOnline: host.online }
}

const ResultsBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  results: z
    .array(
      z.discriminatedUnion('ok', [
        z.object({ requestId: REQUEST_ID, ok: z.literal(true), sealedOffer: z.string().min(1).max(16 * 1024) }),
        z.object({ requestId: REQUEST_ID, ok: z.literal(false), error: z.string().max(500) })
      ])
    )
    .max(32)
})

/** POST /v1/account-devices/results: a host's sealed offers. */
export async function postAccountDeviceResults(request: Request) {
  const body = await readJsonBody(request, ResultsBody, 640 * 1024)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  await recordOfferResults(caller.userId, body.machineId, body.results)
  return { v: 1 }
}

const RevokeBody = z.object({
  v: z.literal(1),
  machineId: MACHINE_ID,
  targetMachineId: MACHINE_ID
})

/** POST /v1/account-devices/revoke: unlinks and signs out one of the account's devices. */
export async function revokeAccountDevice(request: Request) {
  const body = await readJsonBody(request, RevokeBody)
  const caller = await requireMachineBoundCaller(request, body.machineId)
  const target = await findDevice(caller.userId, body.targetMachineId)
  if (!target) {
    throw new HttpError(404, 'device_unknown')
  }
  await revokeDevice(caller.userId, body.targetMachineId)
  return { v: 1 }
}
