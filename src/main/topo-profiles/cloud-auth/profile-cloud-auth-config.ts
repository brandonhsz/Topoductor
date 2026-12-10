import {
  cleanCloudServiceUrl as cleanUrl,
  cleanCloudServiceOrigin as cleanOrigin
} from '../../../shared/network/cloud-service-url'
import {
  buildTopoCloudApiUrl,
  DEFAULT_TOPO_CLOUD_ORIGIN
} from '../../../shared/network/topo-cloud-build-urls'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isDeviceManaged } from '../managed-policy/managed-policy-state'

export type TopoCloudAuthConfig = {
  apiBaseUrl: string
  authorizeEndpoint: string
  sessionEndpoint: string
  refreshEndpoint: string
  capabilitiesEndpoint: string
  profileEndpoint: string
  orgEndpoint: string
  logoutEndpoint: string
  relayTokenEndpoint: string
  connectorTokenEndpoint: string
  relayDirectorUrl: string
  // host-key: a self-hosted relay issues tokens against the host's E2EE key, no Topo Cloud session.
  // auto: the Topo Cloud session when it grants relay.use, else the host key.
  relayAuthMode: RelayAuthMode
  clientId: string
  scope: string
}

export type RelayAuthMode = 'cloud-session' | 'host-key' | 'auto'

const DEFAULT_SCOPE = 'openid profile email offline_access'
const PRODUCTION_API_BASE_URL = DEFAULT_TOPO_CLOUD_ORIGIN
const PRODUCTION_CLIENT_ID = 'topo-desktop'
// Why Topo Cloud: it refuses relay tokens until a relay is deployed (TOPO_RELAY_URL / TOPO_SOLO_RELAY_URL).
const PRODUCTION_RELAY_DIRECTOR_URL = DEFAULT_TOPO_CLOUD_ORIGIN

// Packaged main omits NODE_ENV; use packaged status to gate development auth overrides.
// No installed environment (a bare Node import) reads as unpackaged, as Electron's absent `app` did.
export function isPackagedTopoBuild(): boolean {
  return hasAppEnvironment() && getAppEnvironment().isPackaged()
}

function buildSoloRelayUrl(): string | null {
  return typeof TOPO_SOLO_RELAY_URL === 'string' ? TOPO_SOLO_RELAY_URL : null
}

const RELAY_AUTH_MODES: readonly RelayAuthMode[] = ['cloud-session', 'host-key', 'auto']

function isRelayAuthMode(value: string): value is RelayAuthMode {
  return RELAY_AUTH_MODES.some((mode) => mode === value)
}

// TOPO_RELAY_URL (+ TOPO_RELAY_AUTH=host-key|cloud-session|auto) overrides the relay a build was made with.
export function resolveRelay(
  env: NodeJS.ProcessEnv,
  allowLoopbackHttp: boolean,
  buildRelayUrl: string | null = buildSoloRelayUrl()
): { relayDirectorUrl: string; relayAuthMode: RelayAuthMode } {
  const envRelayUrl = cleanOrigin(env.TOPO_RELAY_URL, allowLoopbackHttp)
  const soloRelayUrl = envRelayUrl ? null : cleanOrigin(buildRelayUrl ?? undefined, false)
  const requested = env.TOPO_RELAY_AUTH?.trim() ?? ''
  // Why auto for a build relay: Topo Cloud signs tokens for its accounts; the host key covers the rest.
  const relayAuthMode: RelayAuthMode = isRelayAuthMode(requested)
    ? requested
    : soloRelayUrl
      ? 'auto'
      : 'cloud-session'
  return {
    relayDirectorUrl: envRelayUrl ?? soloRelayUrl ?? PRODUCTION_RELAY_DIRECTOR_URL,
    relayAuthMode
  }
}

function endpoint(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl}/`).toString()
}

/** The packaged default: a self-hosted cloud baked in by the builder, else Topo Cloud. */
function packagedApiBaseUrl(buildApiUrl: string | null): string {
  return cleanUrl(buildApiUrl ?? undefined, false) ?? PRODUCTION_API_BASE_URL
}

export function getTopoCloudAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedTopoBuild(),
  managed: boolean = isDeviceManaged(),
  buildApiUrl: string | null = buildTopoCloudApiUrl()
): { configured: true; config: TopoCloudAuthConfig } | { configured: false; setupMessage: string } {
  // Packaged managed builds pin first-party endpoints so local env vars cannot spoof topo-cloud.
  const effectiveEnv: NodeJS.ProcessEnv = packaged && managed ? {} : env
  // Plain HTTP token endpoints are development-only.
  const allowLoopbackHttp = !packaged
  const cleanEndpointUrl = (value: string | undefined): string | null =>
    cleanUrl(value, allowLoopbackHttp)
  const configuredApiBaseUrl = effectiveEnv.TOPO_CLOUD_API_URL?.trim()
  // Packaged builds need defaults; first-party endpoints and public client IDs are not secrets.
  const apiBaseUrl = configuredApiBaseUrl
    ? cleanEndpointUrl(configuredApiBaseUrl)
    : packaged
      ? packagedApiBaseUrl(buildApiUrl)
      : null
  const clientId =
    effectiveEnv.TOPO_CLOUD_CLIENT_ID?.trim() || (packaged ? PRODUCTION_CLIENT_ID : undefined)
  if (!apiBaseUrl || !clientId) {
    return {
      configured: false,
      setupMessage: 'Topo Cloud sign-in is not configured for this build.'
    }
  }

  const authBaseUrl = cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_AUTH_URL) ?? apiBaseUrl
  return {
    configured: true,
    config: {
      apiBaseUrl,
      authorizeEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_AUTHORIZE_URL) ??
        endpoint(authBaseUrl, '/v1/desktop/auth/authorize'),
      sessionEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_SESSION_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/session'),
      refreshEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_REFRESH_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/refresh'),
      capabilitiesEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_CAPABILITIES_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/capabilities'),
      profileEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_PROFILE_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/profile'),
      orgEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_ORG_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/org'),
      logoutEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_LOGOUT_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/logout'),
      relayTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_RELAY_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/relay-token'),
      connectorTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.TOPO_CLOUD_CONNECTOR_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/connector-token'),
      ...resolveRelay(effectiveEnv, allowLoopbackHttp),
      clientId,
      scope: effectiveEnv.TOPO_CLOUD_AUTH_SCOPE?.trim() || DEFAULT_SCOPE
    }
  }
}

/** Host-key authentication keeps phone push available without a signed-in account. */
export function getTopoPushGatewayUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedTopoBuild()
): string {
  return resolvePushGatewayOrigin(env, packaged)
}

export function allowsPlaintextTopoCloudSession(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedTopoBuild()
): boolean {
  return (
    env.TOPO_CLOUD_ALLOW_PLAINTEXT_SESSION === '1' && env.NODE_ENV !== 'production' && !packaged
  )
}

export function isTopoCloudDevAuthEnabled(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedTopoBuild()
): boolean {
  return env.TOPO_CLOUD_DEV_AUTH === '1' && env.NODE_ENV !== 'production' && !packaged
}
