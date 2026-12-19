// The phone's Topo sign-in on Topo Cloud's desktop auth routes, as the topo-mobile client: the same
// session (and refresh) a desktop holds, bound to this phone's machine id.
import * as z from 'zod'
import { DEFAULT_TOPO_CLOUD_ORIGIN } from '../../../src/shared/network/topo-cloud-build-urls'

export const TOPO_ACCOUNT_API_BASE_URL = DEFAULT_TOPO_CLOUD_ORIGIN
export const TOPO_ACCOUNT_LOCAL_PROFILE_ID = 'default'
const REQUEST_TIMEOUT_MS = 15_000

export type TopoAccountHttp = { apiBaseUrl: string; fetch: typeof globalThis.fetch }

export type TopoAccountSession = {
  accessToken: string
  refreshToken: string
  /** Epoch ms the access token stops working. */
  expiresAt: number
  userId: string
  email: string
  displayName?: string
  flags: Record<string, boolean>
}

const SessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  cloud: z.object({
    userId: z.string(),
    email: z.string(),
    displayName: z.string().optional()
  }),
  capabilities: z.object({ flags: z.record(z.string(), z.boolean()) }).optional()
})

export const StoredTopoAccountSessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  userId: z.string(),
  email: z.string(),
  displayName: z.string().optional(),
  flags: z.record(z.string(), z.boolean())
})

/** A Topo Cloud answer outside 2xx; `statusCode` is what the account-devices client reads. */
export class TopoAccountHttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly errorCode: string | undefined
  ) {
    super(errorCode ?? `HTTP ${statusCode}`)
  }
}

export async function postTopoAccountJson(
  http: TopoAccountHttp,
  path: string,
  body: unknown,
  options: { signal?: AbortSignal; bearer?: string } = {}
): Promise<{ status: number; json: unknown }> {
  // Hermes has no AbortSignal.timeout of its own.
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS)
  const forward = (): void => abort.abort()
  options.signal?.addEventListener('abort', forward)
  try {
    const response = await http.fetch(new URL(path, `${http.apiBaseUrl}/`).toString(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(options.bearer ? { authorization: `Bearer ${options.bearer}` } : {})
      },
      body: JSON.stringify(body),
      // The body carries claim and refresh tokens; a redirect must never resend them elsewhere.
      redirect: 'manual',
      signal: abort.signal
    })
    const json: unknown = await response.json().catch(() => null)
    return { status: response.status, json }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', forward)
  }
}

function sessionFrom(status: number, json: unknown): TopoAccountSession {
  if (status !== 200) {
    const code =
      json && typeof json === 'object' && 'error' in json ? String(json.error) : undefined
    throw new TopoAccountHttpError(status, code)
  }
  const parsed = SessionResponseSchema.parse(json)
  return {
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    expiresAt: parsed.expiresAt,
    userId: parsed.cloud.userId,
    email: parsed.cloud.email,
    ...(parsed.cloud.displayName ? { displayName: parsed.cloud.displayName } : {}),
    flags: parsed.capabilities?.flags ?? {}
  }
}

export async function exchangeTopoAccountCode(
  http: TopoAccountHttp,
  body: {
    code: string
    codeVerifier: string
    nonce: string
    redirectUri: string
    state: string
    machineId: string
  },
  signal?: AbortSignal
): Promise<TopoAccountSession> {
  const { status, json } = await postTopoAccountJson(
    http,
    'v1/desktop/auth/session',
    { ...body, localProfileId: TOPO_ACCOUNT_LOCAL_PROFILE_ID },
    { signal }
  )
  return sessionFrom(status, json)
}

/** Throws TopoAccountHttpError 401 once Topo Cloud no longer takes the refresh token. */
export async function refreshTopoAccountSession(
  http: TopoAccountHttp,
  body: { refreshToken: string; machineId: string }
): Promise<TopoAccountSession> {
  const { status, json } = await postTopoAccountJson(http, 'v1/desktop/auth/refresh', body)
  return sessionFrom(status, json)
}

export async function logOutTopoAccount(
  http: TopoAccountHttp,
  session: Pick<TopoAccountSession, 'accessToken' | 'refreshToken'>
): Promise<void> {
  await postTopoAccountJson(
    http,
    'v1/desktop/auth/logout',
    { refreshToken: session.refreshToken },
    { bearer: session.accessToken }
  )
}
