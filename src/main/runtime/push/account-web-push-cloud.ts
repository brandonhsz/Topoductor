// This host's side of Topo Cloud's /v1/push/web-subscriptions, as its own signed-in account.
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  getTopoCloudAuthConfig,
  type TopoCloudAuthConfig
} from '../../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { TopoCloudRequestError } from '../../topo-profiles/cloud-auth/profile-cloud-request-error'

const REQUEST_TIMEOUT_MS = 15_000

const SubscriptionSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64),
    endpoint: z.string().url().max(2048),
    keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) })
  })
)

const ListSchema = lazyZodSchema(() =>
  z.object({ v: z.literal(1), subscriptions: z.array(SubscriptionSchema).max(64) })
)

export type AccountWebPushSubscription = z.infer<typeof SubscriptionSchema>

export type AccountWebPushListResult =
  | { status: 'ok'; subscriptions: AccountWebPushSubscription[] }
  | { status: 'signed-out' }
  | { status: 'failed'; error: string }

export type AccountWebPushCloud = {
  list(): Promise<AccountWebPushListResult>
  /** Best effort: the next host to try a retired subscription reports it again. */
  retire(ids: readonly string[]): Promise<void>
}

async function cloudRequest(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  accessToken: string,
  body?: Record<string, unknown>
): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(body ? { 'content-type': 'application/json' } : {})
    },
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...(body ? { body: JSON.stringify({ v: 1, ...body }) } : {})
  })
  const json: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    // A 401 here lets the shared session helper refresh the access token once.
    throw new TopoCloudRequestError(
      response.status,
      json && typeof json === 'object' && 'error' in json ? String(json.error) : undefined
    )
  }
  return json
}

export function createAccountWebPushCloud(
  authConfig: TopoCloudAuthConfig,
  userDataPath: string,
  fetchImpl: typeof globalThis.fetch = mainSessionFetch
): AccountWebPushCloud {
  const call = connectorAccountCloudCall(authConfig, userDataPath)
  const url = (path: string) => new URL(path, `${authConfig.apiBaseUrl}/`).toString()
  return {
    async list() {
      try {
        const answer = await call(async (accessToken) =>
          ListSchema.parse(
            await cloudRequest(fetchImpl, url('v1/push/web-subscriptions'), accessToken)
          )
        )
        return answer.status === 'ok'
          ? { status: 'ok', subscriptions: answer.value.subscriptions }
          : { status: 'signed-out' }
      } catch (error) {
        const message =
          error instanceof TopoCloudRequestError
            ? (error.errorCode ?? error.message)
            : error instanceof Error
              ? error.message
              : String(error)
        return { status: 'failed', error: message }
      }
    },
    async retire(ids) {
      try {
        await call((accessToken) =>
          cloudRequest(fetchImpl, url('v1/push/web-subscriptions/dead'), accessToken, {
            ids: [...ids]
          })
        )
      } catch (error) {
        console.warn('[push] Could not retire dead account web push subscriptions:', error)
      }
    }
  }
}

/** Undefined when this build has no Topo sign-in, so the host pushes to paired phones only. */
export function accountWebPushForProfile(
  userDataPath: string
): { cloud: AccountWebPushCloud; storePath: string } | undefined {
  const auth = getTopoCloudAuthConfig()
  return auth.configured
    ? {
        cloud: createAccountWebPushCloud(auth.config, userDataPath),
        storePath: join(userDataPath, 'account-web-push.json')
      }
    : undefined
}
