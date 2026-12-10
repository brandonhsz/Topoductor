import { cleanCloudServiceOrigin } from './cloud-service-url'

// Topo's own cloud (cloud/apps/topo-cloud): sign-in, connector and the Topo Bots GitHub app.
export const DEFAULT_TOPO_CLOUD_ORIGIN = 'https://topo-cloud.vercel.app'

// Substituted by electron.vite.config.ts; undeclared in the CLI and mobile builds that also reach this module.
declare const TOPO_CLOUD_API_URL: string | null | undefined
declare const TOPO_CONNECTOR_URL: string | null | undefined

/** The self-hosted Topo Cloud origin baked in by the builder; null keeps the default cloud. */
export function buildTopoCloudApiUrl(): string | null {
  return typeof TOPO_CLOUD_API_URL === 'string' && TOPO_CLOUD_API_URL ? TOPO_CLOUD_API_URL : null
}

/** The self-hosted connector origin baked in by the builder; null keeps the default connector. */
export function buildTopoConnectorUrl(): string | null {
  return typeof TOPO_CONNECTOR_URL === 'string' && TOPO_CONNECTOR_URL ? TOPO_CONNECTOR_URL : null
}

/** Topo Cloud's origin: TOPO_CLOUD_API_URL (loopback http only unpackaged), the baked URL, else Topo Cloud. */
export function resolveTopoCloudOrigin(
  env: NodeJS.ProcessEnv,
  packaged: boolean,
  buildApiUrl: string | null = buildTopoCloudApiUrl()
): string {
  return (
    cleanCloudServiceOrigin(env.TOPO_CLOUD_API_URL, !packaged) ??
    cleanCloudServiceOrigin(buildApiUrl ?? undefined, false) ??
    DEFAULT_TOPO_CLOUD_ORIGIN
  )
}
