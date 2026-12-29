import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/chats/bot-account-switch-blocker'
import { TopoAccountService } from '../topo-profiles/topo-account-service'
import { flushUnsavedCloudSessions } from '../topo-profiles/cloud-session/profile-cloud-session-owner'
import { installTopoServerSignIn, TopoServerSignIn } from '../topo-profiles/topo-server-sign-in'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { BotController } from '../bots/core/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { TopodRelay } from './topod-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { topodServedProfileId } from './topod-served-profile'
import type * as TopodConnector from './topod-connector'
import { scheduleTeamPolicyRefresh } from '../topo-profiles/cloud-auth/team-policy-refresh'

/** The daemon's relay host and its Topo account, which signs the relay in and out. */
export async function installTopodRelayAndAccount(
  runtime: Parameters<typeof installTopodTopoAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<TopodRelay> {
  const { createTopodRelay } = await import('./topod-relay')
  const relay = createTopodRelay(registerCleanup)
  installTopodTopoAccount(runtime, relay, registerCleanup)
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installTopodConnectorHost(
  ...args: Parameters<typeof TopodConnector.installTopodConnector>
): Promise<ReturnType<typeof TopodConnector.installTopodConnector>> {
  const { installTopodConnector } = await import('./topod-connector')
  return installTopodConnector(...args)
}

/** topod's Topo account: signed in only through a client that relays the code, never a browser here. */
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
  /** The profile topod serves, chosen at startup. */
  profileId = topodServedProfileId()
): void {
  if (profileId) {
    runtime.parts.bots.serveTopoProfile(profileId)
  }
  const account = new TopoAccountService({
    openBrowser: async () => {
      throw new Error(
        'This server has no browser. Sign it in from a paired client or `topo auth login`.'
      )
    },
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.parts.bots.records,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay and connector at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.parts.bots.getConnectorCloud()?.accountChanged()
      },
      onSignedIn: () => runtime.parts.bots.getConnectorCloud()?.signedIn(),
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.parts.bots.getConnectorCloud()?.signOutStarted()
      },
      onAfterSignOut: () => runtime.parts.bots.getConnectorCloud()?.signOutFinished()
    }
  })
  const server = new TopoServerSignIn({ account })
  installTopoServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installTopoServerSignIn(null))
  // No browser here: Google sign-in prints its link and takes the pasted address, or a paired desktop's.
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
}
