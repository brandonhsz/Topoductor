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
import * as relayToken from '../app/v1/desktop/auth/relay-token/route'
import * as relayJwks from '../app/v1/relay/jwks/route'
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
import * as slackGrants from '../app/v1/connector/slack/grants/route'
import * as slackGrant from '../app/v1/connector/slack/grants/[teamId]/route'
import * as slackConnect from '../app/v1/connector/slack/connect/route'
import * as slackConnectRedeem from '../app/v1/connector/slack/connect/redeem/route'
import * as slackHandOffRedeem from '../app/v1/connector/slack/handoffs/redeem/route'
import * as botSlack from '../app/v1/connector/bots/[botId]/slack/route'
import * as botSlackApps from '../app/v1/connector/bots/[botId]/slack/apps/route'
import * as botSlackMembers from '../app/v1/connector/bots/[botId]/slack/members/route'
import * as botSlackHandOffs from '../app/v1/connector/bots/[botId]/slack/handoffs/route'
import * as botPosts from '../app/v1/connector/bots/[botId]/posts/route'
import * as botAvatar from '../app/v1/connector/bots/[botId]/avatar/route'
import * as connectorReplies from '../app/v1/connector/replies/route'
import * as connectorActions from '../app/v1/connector/actions/route'
import * as connectorLinks from '../app/v1/connector/links/route'
import * as connectorLink from '../app/v1/connector/links/[source]/[workspaceId]/[userId]/route'
import * as githubState from '../app/v1/connector/github/state/route'
import * as githubConnect from '../app/v1/connector/github/connect/route'
import * as githubConnectRedeem from '../app/v1/connector/github/connect/redeem/route'
import * as githubLink from '../app/v1/connector/github/link/route'
import * as githubDefaultBot from '../app/v1/connector/github/default-bot/route'
import * as githubUsers from '../app/v1/connector/github/users/route'
import * as githubWebhook from '../app/v1/github/webhook/route'
import * as githubCallback from '../app/v1/github/callback/route'
import * as accessRequests from '../app/v1/connector/access-requests/route'
import * as accessRequestRedeem from '../app/v1/connector/access-requests/redeem/route'
import * as accessRequestDecision from '../app/v1/connector/access-requests/[requestId]/decision/route'
import * as slackEvents from '../app/v1/slack/events/[appKey]/route'
import * as slackInteractivity from '../app/v1/slack/interactivity/[appKey]/route'
import * as slackOAuthCallback from '../app/v1/slack/oauth/callback/route'
import * as slackConnectCallback from '../app/v1/slack/connect/callback/route'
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
import * as feedback from '../app/v1/feedback/route'
import * as artifacts from '../app/v1/artifacts/route'
import * as artifact from '../app/v1/artifacts/[slug]/route'
import * as sharedArtifact from '../app/a/[slug]/route'
import * as oidcConfiguration from '../app/oidc/.well-known/openid-configuration/route'
import * as oidcJwks from '../app/oidc/jwks/route'
import * as oidcToken from '../app/v1/oidc/token/route'
import * as pkgRoute0 from '../app/v1/skill-packages/uploads/route'
import * as pkgRoute1 from '../app/v1/skill-packages/uploads/[uploadId]/finalize/route'
import * as pkgRoute2 from '../app/v1/package-uploads/[uploadId]/route'
import * as pkgRoute3 from '../app/v1/skill-packages/by-name/[name]/route'
import * as pkgRoute4 from '../app/v1/skill-packages/[packageId]/route'
import * as pkgRoute5 from '../app/v1/skill-packages/[packageId]/versions/[versionId]/download-grants/route'
import * as pkgRoute6 from '../app/v1/skill-packages/[packageId]/shares/route'
import * as pkgRoute7 from '../app/v1/skill-shares/route'
import * as pkgRoute8 from '../app/v1/skill-shares/[shareId]/route'
import * as pkgRoute9 from '../app/v1/skill-shares/[shareId]/download-grants/route'
import * as pkgRoute10 from '../app/v1/bot-packages/by-name/[name]/route'
import * as pkgRoute11 from '../app/v1/bot-packages/[packageId]/shares/route'
import * as pkgRoute12 from '../app/v1/bot-shares/route'
import * as pkgRoute13 from '../app/v1/bot-shares/[shareId]/route'
import * as pkgRoute14 from '../app/v1/bot-shares/[shareId]/download-grants/route'
import * as pkgRoute15 from '../app/v1/package-downloads/[token]/route'
import * as pkgRoute16 from '../app/skills/share/[shareId]/route'
import * as pkgRoute17 from '../app/bots/share/[shareId]/route'
import * as accountDeviceOfferRequests from '../app/v1/account-devices/offer-requests/route'
import * as accountDevicePoll from '../app/v1/account-devices/poll/route'
import * as accountDeviceResults from '../app/v1/account-devices/results/route'
import * as accountDeviceRevoke from '../app/v1/account-devices/revoke/route'
import * as botTurnBeat from '../app/v1/bot-turns/beat/route'
import * as botTurnClaim from '../app/v1/bot-turns/claim/route'
import * as botTurnLeave from '../app/v1/bot-turns/leave/route'
import * as botTurnOffer from '../app/v1/bot-turns/offer/route'
import * as webSessionHostPoll from '../app/v1/web-sessions/host/poll/route'
import * as webSessionHostResults from '../app/v1/web-sessions/host/results/route'
import * as webSessionShareCommand from '../app/v1/web-sessions/share/command/route'
import * as webSessionShareOpen from '../app/v1/web-sessions/share/open/route'
import * as webSessions from '../app/web/sessions/route'
import * as webSessionOpen from '../app/web/sessions/[sessionId]/open/route'
import * as webSessionStop from '../app/web/sessions/[sessionId]/stop/route'
import * as webSessionCommand from '../app/web/sessions/commands/[commandId]/route'
import * as webPushSubscriptions from '../app/web/push/subscriptions/route'
import * as webPushSubscriptionRemove from '../app/web/push/subscriptions/remove/route'
import * as hostWebPushSubscriptions from '../app/v1/push/web-subscriptions/route'
import * as hostWebPushDead from '../app/v1/push/web-subscriptions/dead/route'

export const CLOUD_ORIGIN = 'http://cloud.test'

type Handler = (
  request: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>
type RouteModule = Partial<Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', Handler>>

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
  '/v1/desktop/auth/relay-token': relayToken,
  '/v1/relay/jwks': relayJwks,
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
  '/v1/connector/slack/grants': slackGrants,
  '/v1/connector/slack/grants/[teamId]': slackGrant,
  '/v1/connector/slack/connect': slackConnect,
  '/v1/connector/slack/connect/redeem': slackConnectRedeem,
  '/v1/connector/slack/handoffs/redeem': slackHandOffRedeem,
  '/v1/connector/bots/[botId]/slack': botSlack,
  '/v1/connector/bots/[botId]/slack/apps': botSlackApps,
  '/v1/connector/bots/[botId]/slack/members': botSlackMembers,
  '/v1/connector/bots/[botId]/slack/handoffs': botSlackHandOffs,
  '/v1/connector/bots/[botId]/posts': botPosts,
  '/v1/connector/bots/[botId]/avatar': botAvatar,
  '/v1/connector/replies': connectorReplies,
  '/v1/connector/actions': connectorActions,
  '/v1/connector/links': connectorLinks,
  '/v1/connector/links/[source]/[workspaceId]/[userId]': connectorLink,
  '/v1/connector/github/state': githubState,
  '/v1/connector/github/connect': githubConnect,
  '/v1/connector/github/connect/redeem': githubConnectRedeem,
  '/v1/connector/github/link': githubLink,
  '/v1/connector/github/default-bot': githubDefaultBot,
  '/v1/connector/github/users': githubUsers,
  '/v1/github/webhook': githubWebhook,
  '/v1/github/callback': githubCallback,
  '/v1/connector/access-requests': accessRequests,
  '/v1/connector/access-requests/redeem': accessRequestRedeem,
  '/v1/connector/access-requests/[requestId]/decision': accessRequestDecision,
  '/v1/slack/events/[appKey]': slackEvents,
  '/v1/slack/interactivity/[appKey]': slackInteractivity,
  '/v1/slack/oauth/callback': slackOAuthCallback,
  '/v1/slack/connect/callback': slackConnectCallback,
  '/v1/connector/linear/connect': linearConnect,
  '/v1/connector/linear/connect/redeem': linearConnectRedeem,
  '/v1/connector/linear/state': linearState,
  '/v1/connector/linear/workspaces/[workspaceId]': linearWorkspace,
  '/v1/connector/linear/workspaces/[workspaceId]/members': linearMembers,
  '/v1/connector/linear/workspaces/[workspaceId]/default-bot': linearDefaultBot,
  '/v1/connector/bots/[botId]/linear/comments': botLinearComments,
  '/linear/oauth/callback': linearCallback,
  '/linear/install': linearInstall,
  '/v1/linear/webhook': linearWebhook,
  '/v1/feedback': feedback,
  '/v1/artifacts': artifacts,
  '/v1/artifacts/[slug]': artifact,
  '/a/[slug]': sharedArtifact,
  '/oidc/.well-known/openid-configuration': oidcConfiguration,
  '/oidc/jwks': oidcJwks,
  '/v1/oidc/token': oidcToken,
  '/v1/skill-packages/uploads': pkgRoute0,
  '/v1/skill-packages/uploads/[uploadId]/finalize': pkgRoute1,
  '/v1/package-uploads/[uploadId]': pkgRoute2,
  '/v1/skill-packages/by-name/[name]': pkgRoute3,
  '/v1/skill-packages/[packageId]': pkgRoute4,
  '/v1/skill-packages/[packageId]/versions/[versionId]/download-grants': pkgRoute5,
  '/v1/skill-packages/[packageId]/shares': pkgRoute6,
  '/v1/skill-shares': pkgRoute7,
  '/v1/skill-shares/[shareId]': pkgRoute8,
  '/v1/skill-shares/[shareId]/download-grants': pkgRoute9,
  '/v1/bot-packages/by-name/[name]': pkgRoute10,
  '/v1/bot-packages/[packageId]/shares': pkgRoute11,
  '/v1/bot-shares': pkgRoute12,
  '/v1/bot-shares/[shareId]': pkgRoute13,
  '/v1/bot-shares/[shareId]/download-grants': pkgRoute14,
  '/v1/package-downloads/[token]': pkgRoute15,
  '/skills/share/[shareId]': pkgRoute16,
  '/bots/share/[shareId]': pkgRoute17,
  '/v1/account-devices/poll': accountDevicePoll,
  '/v1/account-devices/offer-requests': accountDeviceOfferRequests,
  '/v1/account-devices/results': accountDeviceResults,
  '/v1/account-devices/revoke': accountDeviceRevoke,
  '/v1/bot-turns/beat': botTurnBeat,
  '/v1/bot-turns/claim': botTurnClaim,
  '/v1/bot-turns/leave': botTurnLeave,
  '/v1/bot-turns/offer': botTurnOffer,
  '/v1/web-sessions/host/poll': webSessionHostPoll,
  '/v1/web-sessions/host/results': webSessionHostResults,
  '/v1/web-sessions/share/open': webSessionShareOpen,
  '/v1/web-sessions/share/command': webSessionShareCommand,
  '/web/sessions': webSessions,
  '/web/sessions/commands/[commandId]': webSessionCommand,
  '/web/sessions/[sessionId]/open': webSessionOpen,
  '/web/sessions/[sessionId]/stop': webSessionStop,
  '/web/push/subscriptions': webPushSubscriptions,
  '/web/push/subscriptions/remove': webPushSubscriptionRemove,
  '/v1/push/web-subscriptions': hostWebPushSubscriptions,
  '/v1/push/web-subscriptions/dead': hostWebPushDead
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
export function freshCloudDatabasePerTest(): void {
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
