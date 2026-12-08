// Proof-rig entry only, never built into a release: the server entry plus the updater wiring that
// production startup does not have yet. P12 moves this registration into the real entry.
import process from 'node:process'
import { TOPOD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../../shared/remote-runtime/serve-supervisor/topod-managed-launch-env'
import { TOPO_SERVE_APPIMAGE_ENV } from '../../../../shared/remote-runtime/serve-supervisor/topod-server-launch-env'
import { resolveUserDataPath } from '../../host-runtime/topod-app-paths'
import { setTopodBeforeStartHook } from '../../serve-startup/topod-command-startup'
import { configureTopodRemoteUpdaterForLaunch } from '../topod-remote-updater-eligibility'

setTopodBeforeStartHook((launch) =>
  configureTopodRemoteUpdaterForLaunch(
    {
      platform: process.platform,
      arch: process.arch,
      supervisorOwned: launch.supervisorOwned,
      managed: Boolean(process.env[TOPOD_MANAGED_ACTIVATION_ROOT_ENV]),
      appImage: Boolean(process.env[TOPO_SERVE_APPIMAGE_ENV])
    },
    {
      userDataPath: resolveUserDataPath(),
      installRoot: launch.installRoot,
      getShutdownTrigger: launch.getShutdownTrigger
    }
  )
)
// After the registration: the entry starts the server as it loads.
void import('../../main')
