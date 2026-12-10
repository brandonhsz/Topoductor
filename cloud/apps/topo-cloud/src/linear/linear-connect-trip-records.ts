// A "Connect Linear" trip's stored state: reading it back, Linear's authorize link, and its ending.
import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  sealConnectLogin,
  type ConnectorConnectInstallOutcome,
  type ConnectorConnectRedeem
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { hashToken, sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import type { LinearTokens } from './linear-api'
import { linearPage } from './linear-browser-pages'
import { LINEAR_AUTHORIZE_URL, type LinearConfig } from './linear-config'

export const LINEAR_CALLBACK_PATH = '/linear/oauth/callback'
// What the app asks for in a workspace: to read and write as itself, and to be mentioned and delegated.
export const LINEAR_APP_SCOPES = 'read,write,app:mentionable,app:assignable'
export const TRIP_TTL_MS = 10 * 60_000

type Stage = 'sign_in' | 'install' | 'done'

export type Identity = {
  userId: string
  name: string
  handle: string
  email?: string
  admin: boolean
  workspace: { id: string; name: string; urlKey: string }
}

export type Trip = {
  stateHash: string
  userId: string | null
  stage: Stage
  verifier: string | null
  loopback: { port: number; nonce: string } | null
  loginKey: string | null
  switchAccount: boolean
  identity: Identity | null
  login: LinearTokens | null
  expiresAt: number
}

export type Answer = ConnectorConnectRedeem | { error: 'not_a_member' }

export const randomCode = () => randomBytes(32).toString('base64url')
export const tripContext = (stateHash: string) => `linear-trip:${stateHash}`
export const redirectUri = (request: Request) => `${publicOrigin(request)}${LINEAR_CALLBACK_PATH}`

export function toTrip(config: LinearConfig, row: Row): Trip {
  const stateHash = String(row.state_hash)
  const open = (value: unknown) =>
    typeof value === 'string'
      ? unsealWithKey(config.sealingKey, value, tripContext(stateHash))
      : null
  const login = open(row.login_sealed)
  return {
    stateHash,
    userId: row.user_id === null ? null : String(row.user_id),
    stage: String(row.stage) as Stage,
    verifier: open(row.verifier_sealed),
    loopback:
      row.loopback_port === null
        ? null
        : { port: Number(row.loopback_port), nonce: String(row.loopback_nonce) },
    loginKey: row.login_key === null ? null : String(row.login_key),
    switchAccount: Number(row.switch_account) === 1,
    identity:
      typeof row.identity_json === 'string' ? (JSON.parse(row.identity_json) as Identity) : null,
    login: login ? (JSON.parse(login) as LinearTokens) : null,
    expiresAt: Number(row.expires_at)
  }
}

export function authorizeUrl(
  config: LinearConfig,
  request: Request,
  state: string,
  options: { actor: 'user' | 'app'; scope: string; challenge?: string; consent: boolean }
): string {
  const url = new URL(LINEAR_AUTHORIZE_URL)
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', redirectUri(request))
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', options.scope)
  url.searchParams.set('state', state)
  url.searchParams.set('actor', options.actor)
  if (options.challenge) {
    url.searchParams.set('code_challenge', options.challenge)
    url.searchParams.set('code_challenge_method', 'S256')
  }
  if (options.consent) {
    url.searchParams.set('prompt', 'consent')
  }
  return url.toString()
}

export function answerFor(
  config: LinearConfig,
  trip: Trip,
  install: ConnectorConnectInstallOutcome
): ConnectorConnectRedeem {
  const identity = trip.identity!
  const login =
    trip.login && trip.loginKey
      ? sealConnectLogin(trip.loginKey, {
          accessToken: trip.login.accessToken,
          refreshToken: trip.login.refreshToken,
          expiresAt: trip.login.expiresAt,
          clientId: config.clientId
        })
      : null
  return {
    identity: {
      userId: identity.userId,
      name: identity.name,
      handle: identity.handle,
      ...(identity.email ? { email: identity.email } : {})
    },
    workspace: identity.workspace,
    install,
    ...(login ? { sealedLogin: login } : {})
  }
}

/** Ends the trip with its one-time result, handed to the loopback or to "Open Topo". */
export async function finish(
  config: LinearConfig,
  trip: Trip,
  answer: Answer,
  now: number
): Promise<Response> {
  const result = randomCode()
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE linear_connect_trips SET stage = 'done', identity_json = ?, login_sealed = NULL,
            verifier_sealed = NULL, result_hash = ?, answer_sealed = ?, expires_at = ?
          WHERE state_hash = ?`,
    args: [
      trip.identity ? JSON.stringify(trip.identity) : null,
      hashToken(result),
      sealWithKey(config.sealingKey, JSON.stringify(answer), tripContext(trip.stateHash)),
      Math.max(trip.expiresAt, now + TRIP_TTL_MS),
      trip.stateHash
    ]
  })
  if (trip.loopback) {
    const back = new URL(`http://127.0.0.1:${trip.loopback.port}${CONNECTOR_CONNECT_LOOPBACK_PATH}`)
    back.searchParams.set('r', result)
    back.searchParams.set('n', trip.loopback.nonce)
    return redirectTo(back.toString())
  }
  return linearPage('Signed in to Linear', 'Open Topo to finish connecting.', {
    label: 'Open Topo',
    href: `topo://linear/link?t=${encodeURIComponent(result)}`
  })
}
