// Linear's OAuth callback for a "Connect Linear" trip: the person's sign-in, then the app's install.
import { hashToken, sealWithKey } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { redirectTo } from '../http/page-redirects'
import {
  exchangeAppCode,
  exchangePkceCode,
  LinearAuthError,
  linearGraphql,
  revokeLinearToken
} from './linear-api'
import { linearPage } from './linear-browser-pages'
import type { LinearConfig } from './linear-config'
import {
  answerFor,
  authorizeUrl,
  finish,
  LINEAR_APP_SCOPES,
  redirectUri,
  toTrip,
  tripContext,
  type Identity,
  type Trip
} from './linear-connect-trip-records'
import { noteLinearWorkspace, readLinearWorkspace, saveLinearInstall } from './linear-workspaces'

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
        ? sealWithKey(
            config.sealingKey,
            JSON.stringify(withIdentity.login),
            tripContext(trip.stateHash)
          )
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
