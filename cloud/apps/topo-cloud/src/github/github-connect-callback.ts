// GitHub's return from a "Connect GitHub" trip: its sign-in, then (to add access) its install page.
import type { ConnectorConnectInstallOutcome } from '@topo-cloud/connector-contract'
import { hashToken, sealWithKey } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import { appJwt, exchangeUserCode, githubCall, githubRequest, type GitHubUser } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import {
  connectedPage,
  finishTrip,
  GITHUB_CALLBACK_PATH,
  readTrip,
  TRIP_TOKENS_CONTEXT,
  usable,
  userInstallations,
  type TripIdentity
} from './github-connect-trip-records'
import { saveInstallation, type GitHubInstallationPayload } from './github-installations'

// An install's own outcome, as GitHub's setup_action says it.
function installOutcomeOf(setupAction: string | null): ConnectorConnectInstallOutcome {
  return setupAction === 'request' ? 'requested' : setupAction ? 'installed' : 'none'
}

/**
 * GET /v1/github/callback: GitHub's sign-in (code + state), and the end of an install (setup_action,
 * installation_id; with "Request user authorization during installation", a code as well).
 */
export async function gitHubCallback(
  config: GitHubAppConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const params = new URL(request.url).searchParams
  const state = params.get('state')
  const code = params.get('code')
  const setupAction = params.get('setup_action')
  const installationId = params.get('installation_id')
  if (installationId && /^\d{1,20}$/.test(installationId)) {
    const installed = await githubRequest<GitHubInstallationPayload>(
      config,
      appJwt(config, now),
      'GET',
      `/app/installations/${installationId}`
    )
    if (installed.ok) {
      await saveInstallation(installed.json, now)
    }
  }
  const trip = state ? await readTrip(hashToken(state)) : null
  if (!usable(trip, now)) {
    // An install begun on GitHub itself, or from a state page's install link: nothing to hand back.
    return connectedPage(request, setupAction ? { installed: '1' } : { error: 'expired' })
  }
  if (params.get('error')) {
    return connectedPage(request, { error: 'cancelled' })
  }
  if (trip.phase === 'installing') {
    return finishTrip(request, trip, installOutcomeOf(setupAction), now)
  }
  if (!code) {
    return connectedPage(request, { error: 'expired' })
  }
  const tokens = await exchangeUserCode(
    config,
    code,
    `${publicOrigin(request)}${GITHUB_CALLBACK_PATH}`,
    trip.codeVerifier,
    now
  )
  if (!tokens) {
    return connectedPage(request, { error: 'unavailable' })
  }
  const user = await githubCall<GitHubUser>(config, tokens.accessToken, 'GET', '/user')
  const identity: TripIdentity = {
    userId: String(user.id),
    login: user.login,
    name: user.name ?? '',
    ...(user.email ? { email: user.email } : {})
  }
  const installations = await userInstallations(config, tokens.accessToken)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE github_connect_trips SET identity_json = ?, tokens_sealed = ? WHERE state_hash = ?`,
    args: [
      JSON.stringify(identity),
      sealWithKey(config.sealingKey, JSON.stringify(tokens), TRIP_TOKENS_CONTEXT(trip.stateHash)),
      trip.stateHash
    ]
  })
  const workspace = trip.addAccessWorkspace?.toLowerCase()
  const reachesWorkspace =
    workspace !== undefined &&
    installations.some((entry) => entry.account?.login.toLowerCase() === workspace)
  if (!trip.addAccess || reachesWorkspace) {
    return finishTrip(request, trip, installations.length > 0 ? 'installed' : 'none', now)
  }
  await db.execute({
    sql: `UPDATE github_connect_trips SET phase = 'installing' WHERE state_hash = ?`,
    args: [trip.stateHash]
  })
  const install = new URL(
    `${config.webUrl}/apps/${encodeURIComponent(config.slug)}/installations/new`
  )
  install.searchParams.set('state', state!)
  return redirectTo(install.toString())
}
