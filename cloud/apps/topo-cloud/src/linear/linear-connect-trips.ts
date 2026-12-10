// "Connect Linear" in one browser trip: the person signs in to Linear (PKCE, actor=user), an admin
// whose workspace lacks Topo installs the app (actor=app) on the way, and the trip hands the Topo
// that started it a one-time result to redeem.
import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  sealConnectLogin,
  type ConnectorConnectInstallOutcome,
  type ConnectorConnectRedeem
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { base64UrlSha256, hashToken, sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import {
  exchangeAppCode,
  exchangePkceCode,
  LinearAuthError,
  linearGraphql,
  revokeLinearToken,
  type LinearTokens
} from './linear-api'
import { linearPage } from './linear-browser-pages'
import { LINEAR_AUTHORIZE_URL, type LinearConfig } from './linear-config'
import { linkLinearUser } from './linear-user-links'
import { noteLinearWorkspace, readLinearWorkspace, saveLinearInstall } from './linear-workspaces'

export const LINEAR_CALLBACK_PATH = '/linear/oauth/callback'
// What the app asks for in a workspace: to read and write as itself, and to be mentioned and delegated.
export const LINEAR_APP_SCOPES = 'read,write,app:mentionable,app:assignable'
const TRIP_TTL_MS = 10 * 60_000

type Stage = 'sign_in' | 'install' | 'done'

type Identity = {
  userId: string
  name: string
  handle: string
  email?: string
  admin: boolean
  workspace: { id: string; name: string; urlKey: string }
}

type Trip = {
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

type Answer = ConnectorConnectRedeem | { error: 'not_a_member' }

const randomCode = () => randomBytes(32).toString('base64url')
const tripContext = (stateHash: string) => `linear-trip:${stateHash}`
const redirectUri = (request: Request) => `${publicOrigin(request)}${LINEAR_CALLBACK_PATH}`

function toTrip(config: LinearConfig, row: Row): Trip {
  const stateHash = String(row.state_hash)
  const open = (value: unknown) =>
    typeof value === 'string' ? unsealWithKey(config.sealingKey, value, tripContext(stateHash)) : null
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
    identity: typeof row.identity_json === 'string' ? (JSON.parse(row.identity_json) as Identity) : null,
    login: login ? (JSON.parse(login) as LinearTokens) : null,
    expiresAt: Number(row.expires_at)
  }
}

function authorizeUrl(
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

/** POST /v1/connector/linear/connect: a new trip for the caller's account; an earlier one is void. */
export async function startLinearConnect(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<{ authorizeUrl: string }> {
  const caller = await requireConnectorCaller(request)
  const start = await readJsonBody(request, ConnectorConnectStartRequestSchema)
  const state = randomCode()
  const stateHash = hashToken(state)
  const verifier = randomCode()
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'DELETE FROM linear_connect_trips WHERE expires_at <= ? OR (user_id = ? AND redeemed_at IS NULL)',
        args: [now, caller.userId]
      },
      {
        sql: `INSERT INTO linear_connect_trips (state_hash, user_id, stage, verifier_sealed, loopback_port,
                loopback_nonce, login_key, switch_account, created_at, expires_at)
              VALUES (?, ?, 'sign_in', ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          stateHash,
          caller.userId,
          sealWithKey(config.sealingKey, verifier, tripContext(stateHash)),
          start.loopbackPort ?? null,
          start.loopbackNonce ?? null,
          start.loginKey ?? null,
          start.switchAccount ? 1 : 0,
          now,
          now + TRIP_TTL_MS
        ]
      }
    ],
    'write'
  )
  return {
    authorizeUrl: authorizeUrl(config, request, state, {
      actor: 'user',
      // Only a Mac that keeps the person's login asks for write.
      scope: start.loginKey ? 'read,write' : 'read',
      challenge: base64UrlSha256(verifier),
      consent: start.switchAccount === true
    })
  }
}

/** GET /linear/install: the link a workspace admin follows to install Topo, from any account. */
export async function startLinearInstall(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const state = randomCode()
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_connect_trips (state_hash, user_id, stage, switch_account, created_at, expires_at)
          VALUES (?, NULL, 'install', 0, ?, ?)`,
    args: [hashToken(state), now, now + TRIP_TTL_MS]
  })
  return redirectTo(
    authorizeUrl(config, request, state, { actor: 'app', scope: LINEAR_APP_SCOPES, consent: false })
  )
}

type WhoAmI = {
  viewer: {
    id: string
    name: string
    displayName: string
    email: string
    active: boolean
    admin: boolean
    guest: boolean
    app: boolean
  }
  organization: { id: string; name: string; urlKey: string }
}

const WHO_AM_I = `query TopoWhoAmI {
  viewer { id name displayName email active admin guest app }
  organization { id name urlKey }
}`

const expiredPage = () =>
  linearPage(
    'This Linear sign-in expired',
    'Go back to Topo and connect Linear again.',
    undefined,
    400
  )

/** GET /linear/oauth/callback: Linear sends both the person's sign-in and the app's install here. */
export async function linearCallback(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const url = new URL(request.url)
  const state = url.searchParams.get('state')
  const db = await getDatabase()
  const row = state
    ? (
        await db.execute({
          sql: `SELECT * FROM linear_connect_trips WHERE state_hash = ? AND expires_at > ? AND stage != 'done'`,
          args: [hashToken(state), now]
        })
      ).rows[0]
    : undefined
  if (!state || !row) {
    return expiredPage()
  }
  const trip = toTrip(config, row)
  const code = url.searchParams.get('code')
  try {
    if (trip.stage === 'sign_in') {
      return code
        ? await signedIn(config, request, trip, state, code, now)
        : linearPage('Linear sign-in cancelled', 'Go back to Topo to try again.')
    }
    return await installed(config, request, trip, code, now)
  } catch (error) {
    if (error instanceof LinearAuthError || error instanceof HttpError) {
      return linearPage('Linear didn’t answer', 'Go back to Topo and try again.', undefined, 502)
    }
    throw error
  }
}

async function signedIn(
  config: LinearConfig,
  request: Request,
  trip: Trip,
  state: string,
  code: string,
  now: number
): Promise<Response> {
  if (!trip.verifier) {
    return expiredPage()
  }
  const tokens = await exchangePkceCode(config, {
    code,
    verifier: trip.verifier,
    redirectUri: redirectUri(request)
  })
  const { viewer, organization } = await linearGraphql<WhoAmI>(tokens.accessToken, WHO_AM_I)
  await noteLinearWorkspace(organization, now)
  if (!viewer.active || viewer.guest || viewer.app) {
    await revokeLinearToken(tokens.accessToken)
    return finish(config, trip, { error: 'not_a_member' }, now)
  }
  const identity: Identity = {
    userId: viewer.id,
    name: viewer.name,
    handle: viewer.displayName,
    ...(viewer.email ? { email: viewer.email } : {}),
    admin: viewer.admin,
    workspace: organization
  }
  if (!trip.loginKey) {
    await revokeLinearToken(tokens.accessToken)
  }
  const withIdentity: Trip = { ...trip, identity, login: trip.loginKey ? tokens : null }
  const workspace = await readLinearWorkspace(organization.id)
  if (workspace?.installed) {
    return finish(config, withIdentity, answerFor(config, withIdentity, 'installed'), now)
  }
  if (!viewer.admin) {
    return finish(config, withIdentity, answerFor(config, withIdentity, 'needs_admin'), now)
  }
  // An admin installs the app on the way, under the same state.
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE linear_connect_trips SET stage = 'install', identity_json = ?, login_sealed = ?
          WHERE state_hash = ?`,
    args: [
      JSON.stringify(identity),
      withIdentity.login
        ? sealWithKey(config.sealingKey, JSON.stringify(withIdentity.login), tripContext(trip.stateHash))
        : null,
      trip.stateHash
    ]
  })
  return redirectTo(
    authorizeUrl(config, request, state, { actor: 'app', scope: LINEAR_APP_SCOPES, consent: false })
  )
}

async function installed(
  config: LinearConfig,
  request: Request,
  trip: Trip,
  code: string | null,
  now: number
): Promise<Response> {
  let installedIn: WhoAmI['organization'] | null = null
  if (code) {
    const tokens = await exchangeAppCode(config, { code, redirectUri: redirectUri(request) }, now)
    const { viewer, organization } = await linearGraphql<WhoAmI>(tokens.accessToken, WHO_AM_I)
    await saveLinearInstall(
      config,
      { workspace: organization, appUserId: viewer.id, tokens, installedByUserId: trip.userId },
      now
    )
    installedIn = organization
  }
  if (!trip.userId || !trip.identity) {
    // An admin's install from a passed-on link: nothing to hand back.
    const db = await getDatabase()
    await db.execute({
      sql: `UPDATE linear_connect_trips SET stage = 'done' WHERE state_hash = ?`,
      args: [trip.stateHash]
    })
    return installedIn
      ? linearPage(
          `Topo is installed in ${installedIn.name}`,
          'People there can now mention @Topo on an issue. You can close this tab.'
        )
      : linearPage('Topo wasn’t installed', 'Nothing changed in Linear. You can close this tab.')
  }
  const outcome = installedIn?.id === trip.identity.workspace.id ? 'installed' : 'none'
  return finish(config, trip, answerFor(config, trip, outcome), now)
}

function answerFor(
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
async function finish(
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

/** POST /v1/connector/linear/connect/redeem: links the caller's account to whom the trip proved. */
export async function redeemLinearConnect(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<ConnectorConnectRedeem> {
  const caller = await requireConnectorCaller(request)
  const { result } = await readJsonBody(request, ConnectorConnectRedeemRequestSchema)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT * FROM linear_connect_trips WHERE result_hash = ? AND redeemed_at IS NULL AND expires_at > ?`,
      args: [hashToken(result), now]
    })
  ).rows[0]
  if (!row) {
    throw new HttpError(409, 'expired')
  }
  if (row.user_id !== caller.userId) {
    throw new HttpError(409, 'wrong_account')
  }
  const spent = await db.execute({
    sql: 'UPDATE linear_connect_trips SET redeemed_at = ? WHERE state_hash = ? AND redeemed_at IS NULL',
    args: [now, String(row.state_hash)]
  })
  const sealed = typeof row.answer_sealed === 'string' ? row.answer_sealed : null
  const opened =
    sealed && unsealWithKey(config.sealingKey, sealed, tripContext(String(row.state_hash)))
  if (spent.rowsAffected === 0 || !opened) {
    throw new HttpError(409, 'expired')
  }
  const answer = JSON.parse(opened) as Answer
  if ('error' in answer) {
    throw new HttpError(409, answer.error)
  }
  const identity = toTrip(config, row).identity!
  await linkLinearUser(
    {
      userId: caller.userId,
      workspaceId: identity.workspace.id,
      linearUserId: identity.userId,
      name: identity.name,
      handle: identity.handle,
      email: identity.email ?? null
    },
    now
  )
  return answer
}
