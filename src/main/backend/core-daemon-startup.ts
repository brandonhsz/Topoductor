import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { installTopodDaemonProviderRelayRoute } from '../topod/host-runtime/topod-runtime-attachments'
import { admitTopodProviderRelaySpawn } from '../topod/host-lifecycle/managed-stop/topod-stop-terminal-admission'
import type { Store } from '../persistence/loading-store/store'
import { trackManagedProviderRelayOwnership } from '../provider-relay/provider-relay-ownership'
import type { BackendServiceCleanup } from './service-composition'
import type { createTopodStartupTiming } from '../topod/diagnostics/topod-startup-timing'

export async function prepareBackendDaemon(
  loginEnvironment: Promise<unknown>,
  timed: ReturnType<typeof createTopodStartupTiming>['time'],
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  beforeDaemonSpawn?: () => Promise<void>
) {
  const { startTopodDaemon, stopTopodDaemon } =
    await import('../topod/daemon/topod-daemon-supervision')
  // Adoption overlaps profile loading. Only a new daemon needs the desktop runtime choice.
  const daemonStartup = loginEnvironment.then(() =>
    timed('daemon', () => startTopodDaemon(process.platform, beforeDaemonSpawn))
  )
  // Observed now: an early abort may never reach the await below.
  void daemonStartup.catch(() => {})
  // Registered first, so it runs last (cleanups run in reverse) and covers an import that throws
  // mid-spawn. It disconnects without killing daemon PTYs that must survive restart, after an
  // in-flight spawn settles; a failed one leaves only the disconnect to do.
  registerCleanup(() => daemonStartup.catch(() => {}).then(() => stopTopodDaemon()))
  return { ready: daemonStartup }
}

export async function installBackendProviderRoutes(
  startup: Promise<unknown>,
  store: Pick<Store, 'getSettings' | 'getBots'>,
  desktop: boolean
): Promise<void> {
  if (!desktop || process.versions.bun) {
    installTopodDaemonProviderRelayRoute(startup, store)
    return
  }
  const { installDesktopDaemonProviderRoutes, initializeDesktopProviderScope } =
    await import('../startup/pty-startup/daemon-provider-relay-binding')
  trackManagedProviderRelayOwnership()
  const ready = startup.catch(() => {})
  installDesktopDaemonProviderRoutes({
    appVersion: getAppEnvironment().getVersion(),
    store: () => store,
    daemonReady: () => ready,
    admitSpawn: admitTopodProviderRelaySpawn
  })
  void ready.then(initializeDesktopProviderScope)
}
