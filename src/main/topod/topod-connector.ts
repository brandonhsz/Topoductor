import { onSystemResume } from '../power/system-power-lifecycle'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { requireLoadedBotSubsystems } from '../runtime/construction/bot-subsystems-slot'
import type { ServerSharedBotHosts } from '../bots/shared-with-me/server-shared-bot-hosts'
import type { Store } from '../persistence/loading-store/store'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import type { BackendServiceCleanup } from '../backend/service-composition'

/** topod's connector, as its own Topo account and install id; installed before RPC admits a sign-in. */
export function installTopodConnector(
  runtime: TopoRuntimeService,
  store: Store,
  sharedHosts: ServerSharedBotHosts | null,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  kind: 'desktop' | 'serve'
): { connect: () => void; fence: () => void; lifetime: AbortSignal } {
  const lifetime = new AbortController()
  // topod loads the bot subsystems before it builds its runtime.
  const host = requireLoadedBotSubsystems().installConnectorHost({
    runtime,
    store,
    userDataPath: getAppEnvironment().getPath('userData'),
    kind,
    isFenced: () => lifetime.signal.aborted
  })
  const fence = (): void => {
    lifetime.abort()
    // Stop shared hosts before a fenced connector can return a signed-out read.
    sharedHosts?.hosts.stop()
    runtime.parts.bots.getConnectorCloud()?.fence()
  }
  return {
    fence,
    lifetime: lifetime.signal,
    // topod applies no persisted proxy, so it connects once its RPC is up. Call it after RPC and
    // automations register their cleanups: cleanups run newest first, so the fence comes before both.
    connect: () => {
      registerCleanup(async () => {
        fence()
        host.stop()
        await sharedHosts?.hosts.flushed()
        // Records of which Slack drawing each bot shows get one bounded last try before exit.
        await runtime.parts.bots.records.slackIcons.shownRecords.finalSave()
      })
      if (kind === 'desktop') {
        registerCleanup(onSystemResume(host.refreshLinearLogins))
        host.startPhoneAccess()
      }
      runtime.parts.bots.getConnectorCloud()?.connect()
      sharedHosts?.start(runtime, () => lifetime.signal.aborted)
    }
  }
}
