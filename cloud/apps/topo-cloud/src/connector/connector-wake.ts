// The connector wake channel (cloud/apps/connector-wake): desktops keep a socket open to the Worker,
// and the cloud tells the Worker which hosts to wake, so polls need not be held or run often.
//   TOPO_CONNECTOR_WAKE_URL          wss://…/v1/connector/wake, offered in hello answers
//   TOPO_CONNECTOR_WAKE_ADMIN_KEY    the Worker's WAKE_ADMIN_KEY (HS256, >= 32 chars)
//   TOPO_CONNECTOR_WAKE_ADMIN_ISSUER the Worker's WAKE_ADMIN_ISSUER (default topo-cloud)
//   TOPO_CONNECTOR_WAKE_ISSUER       wake tokens' issuer, the Worker's WAKE_AUTH_ISSUER
//   TOPO_CONNECTOR_WAKE_SAFETY_POLL_MS  idle safety poll offered (default 180 s)
// Wake tokens are signed with TOPO_RELAY_SIGNING_KEY; the Worker's WAKE_JWKS_URL is /v1/relay/jwks.
import { createHash, createHmac } from 'node:crypto'
import {
  CONNECTOR_WAKE_ADMIN_AUDIENCE,
  CONNECTOR_WAKE_ADMIN_MAX_HOSTS,
  CONNECTOR_WAKE_ADMIN_OP,
  CONNECTOR_WAKE_ADMIN_PATH,
  CONNECTOR_WAKE_ADMIN_PURPOSE,
  CONNECTOR_WAKE_FEATURE,
  CONNECTOR_WAKE_TOKEN_AUDIENCE,
  CONNECTOR_WAKE_TOKEN_PURPOSE,
  ConnectorWakeOfferSchema,
  type ConnectorWakeKind,
  type ConnectorWakeOffer
} from '@topo-cloud/connector-contract'
import { envMs } from '../http/env-duration'
import { relayTokensConfigured, signWithRelayKey } from '../relay/relay-tokens'

export const CONNECTOR_WAKE_TOKEN_TTL_MS = 15 * 60_000
const DEFAULT_SAFETY_POLL_MS = 180_000
const DEFAULT_ISSUER = 'topo-cloud-connector-wake'
const DEFAULT_ADMIN_ISSUER = 'topo-cloud'
// A wake that can't reach the Worker in time is dropped: the host's safety poll still comes.
const ADMIN_TIMEOUT_MS = 2_000

type WakeConfig = {
  wakeUrl: string
  adminUrl: URL
  adminKey: string
  adminIssuer: string
  issuer: string
  safetyPollMs: number
}

export function connectorWakeConfig(env: NodeJS.ProcessEnv = process.env): WakeConfig | null {
  const wakeUrl = env.TOPO_CONNECTOR_WAKE_URL?.trim()
  const adminKey = env.TOPO_CONNECTOR_WAKE_ADMIN_KEY?.trim()
  if (!wakeUrl || !adminKey || adminKey.length < 32 || !relayTokensConfigured(env)) {
    return null
  }
  const safetyPollMs = Math.max(
    30_000,
    envMs(env.TOPO_CONNECTOR_WAKE_SAFETY_POLL_MS, DEFAULT_SAFETY_POLL_MS, 240_000)
  )
  if (!ConnectorWakeOfferSchema.safeParse({ wakeUrl, safetyPollMs }).success) {
    return null
  }
  const adminUrl = new URL(CONNECTOR_WAKE_ADMIN_PATH, wakeUrl)
  adminUrl.protocol = adminUrl.protocol === 'ws:' ? 'http:' : 'https:'
  return {
    wakeUrl,
    adminUrl,
    adminKey,
    adminIssuer: env.TOPO_CONNECTOR_WAKE_ADMIN_ISSUER?.trim() || DEFAULT_ADMIN_ISSUER,
    issuer: env.TOPO_CONNECTOR_WAKE_ISSUER?.trim() || DEFAULT_ISSUER,
    safetyPollMs
  }
}

/** A hello answer's offer: only to a machine that listed the wake feature, and only when configured. */
export function connectorWakeOffer(
  features: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): ConnectorWakeOffer | undefined {
  const config = features.includes(CONNECTOR_WAKE_FEATURE) ? connectorWakeConfig(env) : null
  return config ? { wakeUrl: config.wakeUrl, safetyPollMs: config.safetyPollMs } : undefined
}

/** The token the machine dials the Worker with, minted beside its connector token. */
export function mintConnectorWakeToken(
  userId: string,
  machineId: string,
  now = Date.now(),
  env: NodeJS.ProcessEnv = process.env
): { token: string; expiresAt: number } | undefined {
  const config = connectorWakeConfig(env)
  if (!config) {
    return undefined
  }
  const iat = Math.floor(now / 1000)
  const exp = Math.floor((now + CONNECTOR_WAKE_TOKEN_TTL_MS) / 1000)
  const token = signWithRelayKey(
    {
      iss: config.issuer,
      aud: CONNECTOR_WAKE_TOKEN_AUDIENCE,
      sub: userId,
      mid: machineId,
      purpose: CONNECTOR_WAKE_TOKEN_PURPOSE,
      iat,
      exp
    },
    env
  )
  return token ? { token, expiresAt: exp * 1000 } : undefined
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function adminToken(config: WakeConfig, body: string, now: number): string {
  const claims = {
    iss: config.adminIssuer,
    aud: CONNECTOR_WAKE_ADMIN_AUDIENCE,
    purpose: CONNECTOR_WAKE_ADMIN_PURPOSE,
    op: CONNECTOR_WAKE_ADMIN_OP,
    bodySha256: createHash('sha256').update(body).digest('base64url'),
    iat: Math.floor(now / 1000)
  }
  const signingInput = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(claims)}`
  const signature = createHmac('sha256', config.adminKey).update(signingInput).digest('base64url')
  return `${signingInput}.${signature}`
}

export type WakeTarget = { userId: string; machineId: string }

/**
 * Tells these hosts to poll now. Best effort: never throws, and a host without a socket (or a cloud
 * without the Worker) simply picks the work up on its next poll.
 */
export async function wakeConnectorHosts(
  targets: readonly WakeTarget[],
  kind?: ConnectorWakeKind,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
  now = Date.now()
): Promise<void> {
  const config = connectorWakeConfig(env)
  const hosts = [...new Set(targets.map(({ userId, machineId }) => `${userId}:${machineId}`))]
  if (!config || hosts.length === 0) {
    return
  }
  for (let start = 0; start < hosts.length; start += CONNECTOR_WAKE_ADMIN_MAX_HOSTS) {
    const body = JSON.stringify({
      hosts: hosts.slice(start, start + CONNECTOR_WAKE_ADMIN_MAX_HOSTS),
      ...(kind ? { kind } : {})
    })
    try {
      const response = await fetcher(config.adminUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken(config, body, now)}`,
          'content-type': 'application/json'
        },
        body,
        signal: AbortSignal.timeout(ADMIN_TIMEOUT_MS),
        cache: 'no-store'
      })
      if (!response.ok) {
        console.warn(`[connector-wake] wake answered ${response.status}`)
      }
    } catch (error) {
      console.warn('[connector-wake] wake failed', String((error as Error)?.message ?? error))
    }
  }
}
