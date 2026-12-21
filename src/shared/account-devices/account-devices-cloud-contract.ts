// Topo Cloud's /v1/account-devices routes (cloud/apps/topo-cloud/src/account-devices), as every
// signed-in device calls them: desktop, `topo serve` and the phone.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  accountCloudCaller,
  type AccountCloudCallResult,
  type AccountCloudDeps
} from './account-cloud-caller'

export const TOPO_CLOUD_ACCOUNT_DEVICES_FLAG = 'account.devices'

export type AccountDeviceKind = 'desktop' | 'server' | 'mobile'

export type AccountDevicePollBody = {
  machineId: string
  kind: AccountDeviceKind
  label: string
  platform: string
  topoVersion: string
  /** Ed25519: what this device signs in to the account's hosts with. */
  devicePublicKey: string
  /** Curve25519: hosts seal their offers to it. */
  sealPublicKey: string
  /** Present on a device the others reach over Relay. */
  host?: { publicKey: string; relayHostId: string }
  /** False answers at once instead of holding the poll open. */
  hold?: boolean
}

export const AccountDeviceSchema = lazyZodSchema(() =>
  z.object({
    machineId: z.string(),
    kind: z.enum(['desktop', 'server', 'mobile']),
    label: z.string(),
    platform: z.string(),
    topoVersion: z.string(),
    devicePublicKey: z.string(),
    host: z.object({ publicKey: z.string(), relayHostId: z.string() }).nullable(),
    online: z.boolean(),
    createdAt: z.number(),
    lastSeenAt: z.number(),
    revokedAt: z.number().nullable(),
    self: z.boolean()
  })
)
export type AccountDevice = z.infer<typeof AccountDeviceSchema>

export const AccountDeviceOfferRequestSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(160),
    requesterMachineId: z.string(),
    devicePublicKey: z.string(),
    sealPublicKey: z.string()
  })
)
export type AccountDeviceOfferRequest = z.infer<typeof AccountDeviceOfferRequestSchema>

export const AccountDevicePollAnswerSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    serverNow: z.number(),
    devices: z.array(AccountDeviceSchema).max(500),
    requests: z.array(AccountDeviceOfferRequestSchema).max(64),
    offers: z
      .array(
        z.object({ requestId: z.string(), hostMachineId: z.string(), sealedOffer: z.string() })
      )
      .max(500),
    revokedKeys: z.array(z.string()).max(500),
    revokedMachineIds: z.array(z.string()).max(500).default([]),
    pausedForMs: z.number().int().min(0).max(120_000).optional()
  })
)
export type AccountDevicePollAnswer = z.infer<typeof AccountDevicePollAnswerSchema>

export type AccountDeviceOfferResult =
  | { requestId: string; ok: true; sealedOffer: string }
  | { requestId: string; ok: false; error: string }

export type AccountDevicesCallResult<T> = AccountCloudCallResult<T>

export type AccountDevicesCloud = {
  poll(
    body: AccountDevicePollBody,
    signal?: AbortSignal
  ): Promise<AccountDevicesCallResult<AccountDevicePollAnswer>>
  requestOffer(body: {
    machineId: string
    hostMachineId: string
  }): Promise<AccountDevicesCallResult<{ requestId: string; hostOnline: boolean }>>
  report(body: {
    machineId: string
    results: AccountDeviceOfferResult[]
  }): Promise<AccountDevicesCallResult<null>>
  revoke(body: {
    machineId: string
    targetMachineId: string
  }): Promise<AccountDevicesCallResult<null>>
}

const POLL_TIMEOUT_MS = 40_000
const CALL_TIMEOUT_MS = 15_000

export function createAccountDevicesCloud(deps: AccountCloudDeps): AccountDevicesCloud {
  const { post, run } = accountCloudCaller(deps)
  return {
    poll: (body, signal) =>
      run(async (token) =>
        AccountDevicePollAnswerSchema.parse(
          await post('v1/account-devices/poll', token, body, POLL_TIMEOUT_MS, signal)
        )
      ),
    requestOffer: (body) =>
      run(async (token) => {
        const answer = z
          .object({ requestId: z.string(), hostOnline: z.boolean() })
          .parse(await post('v1/account-devices/offer-requests', token, body, CALL_TIMEOUT_MS))
        return answer
      }),
    report: (body) =>
      run(async (token) => {
        await post('v1/account-devices/results', token, body, CALL_TIMEOUT_MS)
        return null
      }),
    revoke: (body) =>
      run(async (token) => {
        await post('v1/account-devices/revoke', token, body, CALL_TIMEOUT_MS)
        return null
      })
  }
}
