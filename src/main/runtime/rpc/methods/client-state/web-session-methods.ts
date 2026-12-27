// Topo's own Settings start, list, link and stop this host's Topo Cloud web sessions.
import {
  WebSessionStart,
  WebSessionTarget,
  type WebSessionLink,
  type WebSessionListing
} from '../../../../../shared/rpc-contract/client-ui/web-session-params'
import { getCloudWebSessionHost } from '../../../../cloud-web-sessions/cloud-web-session-registry'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'

/** A link opens this computer to a browser, so only a person at a Topo desktop app may ask:
 *  never the CLI, an agent, a phone or a browser. */
function requireDesktopPerson(context: RpcContext) {
  const scope = context.callerScope
  if (
    !isPersonCaller(context) ||
    context.clientKind === 'mobile' ||
    (scope?.kind === 'runtime-paired' && scope.browser)
  ) {
    throw new InvalidArgumentError('Start web sessions from the Topo desktop app.')
  }
  const host = getCloudWebSessionHost()
  if (!host) {
    throw new InvalidArgumentError('This host is not signed in to Topo Cloud.')
  }
  return host
}

function linkOf(
  minted: { ok: true; webClientUrl: string } | { ok: false; error: string },
  sessionId: string,
  expiresAt: number | undefined
): WebSessionLink {
  if (!minted.ok) {
    throw new InvalidArgumentError(minted.error)
  }
  return { sessionId, url: minted.webClientUrl, expiresAt: expiresAt ?? 0 }
}

export const WEB_SESSION_METHODS = [
  defineMethod({
    name: 'settings.webSessionStart',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: WebSessionStart,
    handler: async (params, context): Promise<WebSessionLink> => {
      const minted = await requireDesktopPerson(context).startSession(
        params.ttlMinutes * 60_000,
        params.privateFolderName?.trim() || undefined
      )
      return linkOf(minted, minted.sessionId, minted.ok ? minted.expiresAt : undefined)
    }
  }),
  defineMethod({
    name: 'settings.webSessionLink',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: WebSessionTarget,
    handler: async (params, context): Promise<WebSessionLink> => {
      const minted = await requireDesktopPerson(context).mintLink(params.sessionId)
      return linkOf(minted, params.sessionId, minted.ok ? minted.expiresAt : undefined)
    }
  }),
  defineMethod({
    name: 'settings.webSessionStop',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: WebSessionTarget,
    handler: async (params, context) => {
      await requireDesktopPerson(context).stopSession(params.sessionId)
      return { ok: true as const }
    }
  }),
  defineMethod({
    name: 'settings.webSessionList',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (): WebSessionListing => ({
      sessions: getCloudWebSessionHost()?.liveSessions() ?? []
    })
  })
]
