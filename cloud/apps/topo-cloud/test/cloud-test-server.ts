import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach } from 'vitest'
import { closeDatabase } from '../src/database/topo-cloud-database'
import * as authorize from '../app/v1/desktop/auth/authorize/route'
import * as capabilities from '../app/v1/desktop/auth/capabilities/route'
import * as clients from '../app/v1/desktop/auth/clients/[clientId]/route'
import * as connectorToken from '../app/v1/desktop/auth/connector-token/route'
import * as logout from '../app/v1/desktop/auth/logout/route'
import * as org from '../app/v1/desktop/auth/org/route'
import * as profile from '../app/v1/desktop/auth/profile/route'
import * as refresh from '../app/v1/desktop/auth/refresh/route'
import * as session from '../app/v1/desktop/auth/session/route'
import * as serverSignInRequests from '../app/v1/server-sign-in/requests/route'
import * as serverSignInPoll from '../app/v1/server-sign-in/requests/poll/route'
import * as serverSignInClose from '../app/v1/server-sign-in/requests/close/route'
import * as webAuthorize from '../app/web/authorize/route'
import * as webServerSignIn from '../app/web/server-sign-in/route'
import * as webSignIn from '../app/web/sign-in/route'
import * as webSignOut from '../app/web/sign-out/route'
import * as webSignOutEverywhere from '../app/web/sign-out-everywhere/route'
import * as webSignUp from '../app/web/sign-up/route'
import * as connectorHello from '../app/v1/connector/hello/route'
import * as connectorBotPages from '../app/v1/connector/bot-pages/route'
import * as connectorPoll from '../app/v1/connector/poll/route'
import * as connectorAcks from '../app/v1/connector/acks/route'
import * as connectorEvents from '../app/v1/connector/events/route'
import * as webhooks from '../app/v1/connector/webhooks/route'
import * as webhook from '../app/v1/connector/webhooks/[hookId]/route'
import * as webhookState from '../app/v1/connector/webhooks/[hookId]/state/route'
import * as webhookReveal from '../app/v1/connector/webhooks/[hookId]/reveal/route'
import * as webhookRotate from '../app/v1/connector/webhooks/[hookId]/rotate/route'
import * as webhookSecret from '../app/v1/connector/webhooks/[hookId]/secret/route'
import * as webhookSample from '../app/v1/connector/webhooks/[hookId]/sample/route'
import * as webhookCalls from '../app/v1/connector/webhooks/[hookId]/calls/route'
import * as callEnvelope from '../app/v1/connector/webhook-calls/[callId]/envelope/route'
import * as callStart from '../app/v1/connector/webhook-calls/[callId]/start/route'
import * as publicHook from '../app/hooks/[hookId]/route'
import * as publicHookWithKey from '../app/hooks/[hookId]/[key]/route'
import * as replies from '../app/v1/connector/replies/route'
import * as actions from '../app/v1/connector/actions/route'
import * as links from '../app/v1/connector/links/route'
import * as link from '../app/v1/connector/links/[source]/[workspaceId]/[userId]/route'
import * as accessRequests from '../app/v1/connector/access-requests/route'
import * as accessRequestRedeem from '../app/v1/connector/access-requests/redeem/route'
import * as accessRequestDecision from '../app/v1/connector/access-requests/[requestId]/decision/route'
import * as linearConnect from '../app/v1/connector/linear/connect/route'
import * as linearConnectRedeem from '../app/v1/connector/linear/connect/redeem/route'
import * as linearState from '../app/v1/connector/linear/state/route'
import * as linearWorkspace from '../app/v1/connector/linear/workspaces/[workspaceId]/route'
import * as linearMembers from '../app/v1/connector/linear/workspaces/[workspaceId]/members/route'
import * as linearDefaultBot from '../app/v1/connector/linear/workspaces/[workspaceId]/default-bot/route'
import * as botLinearComments from '../app/v1/connector/bots/[botId]/linear/comments/route'
import * as linearCallback from '../app/linear/oauth/callback/route'
import * as linearInstall from '../app/linear/install/route'
import * as linearWebhook from '../app/v1/linear/webhook/route'

export const CLOUD_ORIGIN = 'http://cloud.test'

type Handler = (
  request: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>
type RouteModule = Partial<Record<'GET' | 'POST' | 'PUT' | 'DELETE', Handler>>

// App Router paths, `[name]` for a dynamic segment, as the files under app/ name them.
const ROUTES: Record<string, unknown> = {
  '/v1/desktop/auth/authorize': authorize,
  '/v1/desktop/auth/capabilities': capabilities,
  '/v1/desktop/auth/clients/[clientId]': clients,
  '/v1/desktop/auth/connector-token': connectorToken,
  '/v1/desktop/auth/logout': logout,
  '/v1/desktop/auth/org': org,
  '/v1/desktop/auth/profile': profile,
  '/v1/desktop/auth/refresh': refresh,
  '/v1/desktop/auth/session': session,
  '/v1/server-sign-in/requests': serverSignInRequests,
  '/v1/server-sign-in/requests/poll': serverSignInPoll,
  '/v1/server-sign-in/requests/close': serverSignInClose,
  '/web/authorize': webAuthorize,
  '/web/server-sign-in': webServerSignIn,
  '/web/sign-in': webSignIn,
  '/web/sign-out': webSignOut,
  '/web/sign-out-everywhere': webSignOutEverywhere,
  '/web/sign-up': webSignUp,
  '/v1/connector/hello': connectorHello,
  '/v1/connector/bot-pages': connectorBotPages,
  '/v1/connector/poll': connectorPoll,
  '/v1/connector/acks': connectorAcks,
  '/v1/connector/events': connectorEvents,
  '/v1/connector/webhooks': webhooks,
  '/v1/connector/webhooks/[hookId]': webhook,
  '/v1/connector/webhooks/[hookId]/state': webhookState,
  '/v1/connector/webhooks/[hookId]/reveal': webhookReveal,
  '/v1/connector/webhooks/[hookId]/rotate': webhookRotate,
  '/v1/connector/webhooks/[hookId]/secret': webhookSecret,
  '/v1/connector/webhooks/[hookId]/sample': webhookSample,
  '/v1/connector/webhooks/[hookId]/calls': webhookCalls,
  '/v1/connector/webhook-calls/[callId]/envelope': callEnvelope,
  '/v1/connector/webhook-calls/[callId]/start': callStart,
  '/hooks/[hookId]': publicHook,
  '/hooks/[hookId]/[key]': publicHookWithKey,
  '/v1/connector/replies': replies,
  '/v1/connector/actions': actions,
  '/v1/connector/links': links,
  '/v1/connector/links/[source]/[workspaceId]/[userId]': link,
  '/v1/connector/access-requests': accessRequests,
  '/v1/connector/access-requests/redeem': accessRequestRedeem,
  '/v1/connector/access-requests/[requestId]/decision': accessRequestDecision,
  '/v1/connector/linear/connect': linearConnect,
  '/v1/connector/linear/connect/redeem': linearConnectRedeem,
  '/v1/connector/linear/state': linearState,
  '/v1/connector/linear/workspaces/[workspaceId]': linearWorkspace,
  '/v1/connector/linear/workspaces/[workspaceId]/members': linearMembers,
  '/v1/connector/linear/workspaces/[workspaceId]/default-bot': linearDefaultBot,
  '/v1/connector/bots/[botId]/linear/comments': botLinearComments,
  '/linear/oauth/callback': linearCallback,
  '/linear/install': linearInstall,
  '/v1/linear/webhook': linearWebhook
}

function matchRoute(
  pathname: string
): { route: RouteModule; params: Record<string, string> } | null {
  const parts = pathname.split('/')
  for (const [pattern, route] of Object.entries(ROUTES)) {
    const wanted = pattern.split('/')
    if (wanted.length !== parts.length) {
      continue
    }
    const params: Record<string, string> = {}
    const matches = wanted.every((segment, index) => {
      const part = parts[index] ?? ''
      const name = /^\[(\w+)\]$/.exec(segment)?.[1]
      if (name) {
        params[name] = decodeURIComponent(part)
        return part.length > 0
      }
      return segment === part
    })
    if (matches) {
      return { route: route as RouteModule, params }
    }
  }
  return null
}

/** A fetch that runs this app's route handlers in process, the way Next would call them. */
export const cloudFetch: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input instanceof URL ? input.toString() : input, init)
  const matched = matchRoute(new URL(request.url).pathname)
  const handler = matched?.route[request.method as keyof RouteModule]
  if (!matched || !handler) {
    return new Response('Not Found', { status: 404 })
  }
  return handler(request, { params: Promise.resolve(matched.params) })
}

/** A fresh SQLite database file per test, migrated on first use like a dev server. */
export function useFreshCloudDatabase(): void {
  const dir = mkdtempSync(join(tmpdir(), 'topo-cloud-test-'))
  let count = 0
  beforeEach(async () => {
    await closeDatabase()
    process.env.TURSO_DATABASE_URL = `file:${join(dir, `db-${count++}.sqlite`)}`
    delete process.env.TURSO_AUTH_TOKEN
    delete process.env.TOPO_CLOUD_PUBLIC_URL
  })
  afterAll(async () => {
    await closeDatabase()
    rmSync(dir, { recursive: true, force: true })
  })
}
