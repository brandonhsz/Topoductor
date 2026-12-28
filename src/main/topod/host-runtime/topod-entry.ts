import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './topod-app-paths'
import { prepareTopodCliLauncher } from '../serve-startup/topod-cli-launcher'
import { startTopodChildProcessHelper } from './topod-child-process-helper'
import { installTopodHostAdapters, runTopodQuitHandlers } from './topod-host-adapters'
import { prepareTopodSecretStoreAndMigrate } from '../credentials/topod-secret-store-startup'
import type { TopodHandle, TopodOptions } from '../serve-startup/topod-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { TOPO_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { trackManagedProviderRelayOwnership } from '../../provider-relay/provider-relay-ownership'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startTopod(options: TopodOptions = {}): Promise<TopodHandle> {
  installTopodHostAdapters()
  trackManagedProviderRelayOwnership()
  // Worker-row writers read the boot id synchronously; prime it before any worker starts.
  void import('../../system/system-boot').then(({ readSystemBootId }) => readSystemBootId())
  // Inherited terminal identity must not fence topod’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.TOPO_USER_DATA_PATH = userDataPath
  startTopodChildProcessHelper()
  return startBackendCore({
    userDataPath,
    supervised: process.env[TOPO_SERVE_SUPERVISED_ENV] === '1',
    startedByTopoServe: process.env[TOPO_SERVE_SUPERVISED_ENV] !== undefined,
    options,
    prepareCliLauncher: prepareTopodCliLauncher,
    prepareSecrets: prepareTopodSecretStoreAndMigrate,
    runQuitHandlers: runTopodQuitHandlers
  })
}
