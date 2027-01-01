import { redeclarePairedDesktopAccounts } from '../runtime/environments/connections/runtime-environment-request-connections'
import { refreshSharedHosts } from '../bots/shared-with-me/runtime-environment-shared-hosts'
import type { OpenAccountBrowser } from '../topo-profiles/cloud-console/cloud-console-link'
import { TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL } from '#shared/topo-profiles/topo-profile-channels'
import { broadcastToAllWindows } from '../host/full-window-broadcast-port'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/chats/bot-account-switch-blocker'
import { TopoAccountService } from '../topo-profiles/topo-account-service'
import { flushUnsavedCloudSessions } from '../topo-profiles/cloud-session/profile-cloud-session-owner'
import { installTopoServerSignIn, TopoServerSignIn } from '../topo-profiles/topo-server-sign-in'
import { setBotToolSignInBrowser } from '../bots/tool-oauth/bot-tool-sign-in-browser-slot'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { BotController } from '../bots/core/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { TopodRelay } from './topod-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { topodServedProfileId } from './topod-served-profile'
import type * as TopodConnector from './topod-connector'
import { scheduleTeamPolicyRefresh } from '../topo-profiles/cloud-auth/team-policy-refresh'

export type DesktopAccountBrowsers = {
  openAccount: OpenAccountBrowser
  openSignIn: (url: string) => Promise<void>
}

/** The daemon's relay host and its Topo account, which signs the relay in and out. */
export async function installTopodRelayAndAccount(
  runtime: Parameters<typeof installTopodTopoAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  browsers?: DesktopAccountBrowsers
): Promise<{ relay: TopodRelay; topoAccount: TopoAccountService }> {
  const { createTopodRelay } = await import('./topod-relay')
  const relay = createTopodRelay(registerCleanup)
  const topoAccount = installTopodTopoAccount(runtime, relay, registerCleanup, browsers)
  return { relay, topoAccount }
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installTopodConnectorHost(
  ...args: Parameters<typeof TopodConnector.installTopodConnector>
): Promise<ReturnType<typeof TopodConnector.installTopodConnector>> {
  const { installTopodConnector } = await import('./topod-connector')
  return installTopodConnector(...args)
}

/** Only the desktop host can start browser sign-in here. */
export function installTopodTopoAccount(
  runtime: {
    parts: {
      bots: {
        records: Pick<BotController, 'list'>
        serveTopoProfile: (profileId: string) => void
        getConnectorCloud: () => Pick<
          ConnectorCloud,
          'accountChanged' | 'signOutStarted' | 'signOutFinished' | 'signedIn'
        > | null
      }
    }
  },
  relay: Pick<TopodRelay, 'accountChanged' | 'signOutStarted'>,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  browsers?: DesktopAccountBrowsers,
  /** The profile topod serves, chosen at startup. */
  profileId = topodServedProfileId()
): TopoAccountService {
  if (profileId) {
    runtime.parts.bots.serveTopoProfile(profileId)
  }
  const account = new TopoAccountService({
    openBrowser:
      browsers?.openAccount ??
      (async () => {
        throw new Error(
          'This server has no browser. Sign it in from a paired client or `topo auth login`.'
        )
      }),
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.parts.bots.records,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay and connector at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.parts.bots.getConnectorCloud()?.accountChanged()
        refreshSharedHosts()
        redeclarePairedDesktopAccounts()
        broadcastToAllWindows(TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
      },
      onSignedIn: () => runtime.parts.bots.getConnectorCloud()?.signedIn(),
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.parts.bots.getConnectorCloud()?.signOutStarted()
        refreshSharedHosts()
      },
      onAfterSignOut: () => {
        runtime.parts.bots.getConnectorCloud()?.signOutFinished()
        refreshSharedHosts()
        redeclarePairedDesktopAccounts()
        broadcastToAllWindows(TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
      }
    }
  })
  const server = new TopoServerSignIn({ account })
  installTopoServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installTopoServerSignIn(null))
  installGoogleConnect(new GoogleConnect({ openBrowser: browsers?.openSignIn }))
  if (browsers) {
    setBotToolSignInBrowser(browsers.openSignIn)
    registerCleanup(() => setBotToolSignInBrowser(null))
  }
  registerCleanup(() => installGoogleConnect(null))
  return account
}
