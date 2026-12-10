import { isAbsolute } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../app-lifecycle/app-environment'

export const TOPO_DESKTOP_BUN_AOT_RUNTIME_ENV = 'TOPO_DESKTOP_BUN_AOT_RUNTIME'

/**
 * Optional dev-only opt-in path to a compiled multi-dispatch `topo-runtime` Bun AOT binary for
 * Desktop helper processes (`daemon-entry`, `daemon-relay-entry`, `session-scanner-service-entry`,
 * `computer-sidecar`, `backend-entry`). Ignored in packaged builds or when unset/non-absolute.
 */
export function resolveDesktopBunAotRuntimePath(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  if (hasAppEnvironment() && getAppEnvironment().isPackaged()) {
    return null
  }
  const configured = env[TOPO_DESKTOP_BUN_AOT_RUNTIME_ENV]?.trim()
  if (!configured || !isAbsolute(configured)) {
    return null
  }
  return configured
}
