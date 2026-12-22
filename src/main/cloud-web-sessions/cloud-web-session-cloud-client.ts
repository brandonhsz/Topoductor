// This host's side of Topo Cloud's /v1/web-sessions/host routes, as its own signed-in account.
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { PrivateFolderName } from '../../shared/cloud-web-sessions/private-folder-contract'
import { TopoCloudRequestError } from '../topo-profiles/cloud-auth/profile-cloud-client'
import type { TopoCloudAuthConfig } from '../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { connectorAccountCloudCall } from '../connector-cloud/connector-token-mint'
import type { CloudWebSessionShare } from './cloud-web-session-share-links'

const POLL_TIMEOUT_MS = 40_000
const REPORT_TIMEOUT_MS = 15_000

const CommandSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(160),
    sessionId: z.string().min(1).max(128),
    kind: z.enum(['open', 'stop']),
    browserPublicKey: z.string().max(128).optional(),
    expiresAt: z.number(),
    visibleRepoIds: z.array(z.string().min(1).max(300)).max(200).optional(),
    /** The session works in this person's own folder workspace, shown no projects. */
    privateFolder: z.object({ name: PrivateFolderName }).optional()
  })
)

const PollAnswerSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    serverNow: z.number(),
    commands: z.array(CommandSchema).max(64),
    pausedForMs: z.number().int().min(0).max(120_000).optional()
  })
)

export type CloudWebSessionCommand = z.infer<typeof CommandSchema>
export type CloudWebSessionPollAnswer = z.infer<typeof PollAnswerSchema>

export type CloudWebSessionPollBody = {
  machineId: string
  label: string
  platform: string
  topoVersion: string
  webClient: boolean
  active: string[]
  /** What the session picker lists to limit a session's repos. */
  repos: CloudWebSessionRepo[]
  /** Sessions started from Topo itself, which the cloud adds to its list. */
  startedHere: { sessionId: string; expiresAt: number; privateFolderName?: string }[]
  /** Hashes of each live session's share token; the token itself never leaves this host. */
  shares: CloudWebSessionShare[]
  /** This host holds a private-folder session to its folder, so the cloud may offer one. */
  privateFolders: true
}

export type CloudWebSessionRepo = { id: string; name: string }

export type CloudWebSessionCommandResult =
  | { commandId: string; ok: true; sealedOffer: string }
  | { commandId: string; ok: false; error: string }

export type CloudWebSessionStateReport = {
  sessionId: string
  state: 'ready' | 'stopped' | 'failed'
  error?: string
}

export type CloudWebSessionCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'signed-out' }
  | { status: 'failed'; error: string }

export type CloudWebSessionCloud = {
  poll(
    body: CloudWebSessionPollBody,
    signal: AbortSignal
  ): Promise<CloudWebSessionCallResult<CloudWebSessionPollAnswer>>
  report(body: {
    machineId: string
    results: CloudWebSessionCommandResult[]
    sessions: CloudWebSessionStateReport[]
  }): Promise<CloudWebSessionCallResult<null>>
}

async function postJson(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  accessToken: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ v: 1, ...body }),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs)
  })
  const json: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const code =
      json && typeof json === 'object' && 'error' in json ? String(json.error) : undefined
    throw new TopoCloudRequestError(response.status, code)
  }
  return json
}

function failure(error: unknown): { status: 'failed'; error: string } {
  if (error instanceof TopoCloudRequestError) {
    return { status: 'failed', error: error.errorCode ?? error.message }
  }
  return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
}

export function createCloudWebSessionCloud(
  authConfig: TopoCloudAuthConfig,
  userDataPath: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): CloudWebSessionCloud {
  const call = connectorAccountCloudCall(authConfig, userDataPath)
  const url = (path: string) => new URL(path, `${authConfig.apiBaseUrl}/`).toString()
  return {
    async poll(body, signal) {
      try {
        const answer = await call(async (accessToken) =>
          PollAnswerSchema.parse(
            await postJson(
              fetchImpl,
              url('v1/web-sessions/host/poll'),
              accessToken,
              body,
              POLL_TIMEOUT_MS,
              signal
            )
          )
        )
        return answer.status === 'ok' ? answer : { status: 'signed-out' }
      } catch (error) {
        return failure(error)
      }
    },
    async report(body) {
      try {
        const answer = await call(async (accessToken) => {
          await postJson(
            fetchImpl,
            url('v1/web-sessions/host/results'),
            accessToken,
            body,
            REPORT_TIMEOUT_MS
          )
          return null
        })
        return answer.status === 'ok' ? answer : { status: 'signed-out' }
      } catch (error) {
        return failure(error)
      }
    }
  }
}
