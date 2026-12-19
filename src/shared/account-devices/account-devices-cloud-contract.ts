// Topo Cloud's /v1/account-devices routes (cloud/apps/topo-cloud/src/account-devices), as every
// signed-in device calls them: desktop, `topo serve` and the phone.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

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

export type AccountDevicesCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'signed-out' }
  | { status: 'failed'; error: string; httpStatus?: number }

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

type HttpFailure = { statusCode: number; errorCode?: string; message: string }

class AccountDevicesHttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly errorCode: string | undefined
  ) {
    super(errorCode ?? `HTTP ${statusCode}`)
  }
}

function asHttpFailure(error: unknown): HttpFailure | null {
  if (!(error instanceof Error)) {
    return null
  }
  const statusCode: unknown = Reflect.get(error, 'statusCode')
  const errorCode: unknown = Reflect.get(error, 'errorCode')
  return typeof statusCode === 'number'
    ? {
        statusCode,
        errorCode: typeof errorCode === 'string' ? errorCode : undefined,
        message: error.message
      }
    : null
}

/** Every call runs under `withAccessToken`, which refreshes the sign-in once on a 401 the platform's
 *  own way and answers null once signed out. */
export function createAccountDevicesCloud(deps: {
  apiBaseUrl: string
  fetch: typeof globalThis.fetch
  withAccessToken: <T>(
    operation: (accessToken: string) => Promise<T>
  ) => Promise<{ status: 'ok'; value: T } | { status: 'signed-out' }>
  /** The platform's HTTP error, so its session refresh recognizes a rejected access token. */
  httpError?: (statusCode: number, errorCode: string | undefined) => Error
}): AccountDevicesCloud {
  const httpError =
    deps.httpError ??
    ((statusCode, errorCode) => new AccountDevicesHttpError(statusCode, errorCode))
  const post = async (
    path: string,
    accessToken: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<unknown> => {
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await deps.fetch(new URL(path, `${deps.apiBaseUrl}/`).toString(), {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, ...body }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    const json: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const code =
        json && typeof json === 'object' && 'error' in json ? String(json.error) : undefined
      throw httpError(response.status, code)
    }
    return json
  }
  const run = async <T>(
    operation: (accessToken: string) => Promise<T>
  ): Promise<AccountDevicesCallResult<T>> => {
    try {
      const answer = await deps.withAccessToken(operation)
      return answer.status === 'ok' ? answer : { status: 'signed-out' }
    } catch (error) {
      const http = asHttpFailure(error)
      if (http) {
        return http.statusCode === 401
          ? { status: 'signed-out' }
          : { status: 'failed', error: http.errorCode ?? http.message, httpStatus: http.statusCode }
      }
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }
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
