import type { TopoCloudAuthConfig } from '../../../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { ensureActiveTopoProfile } from '../../../topo-profiles/profile-index-store'
import {
  readFreshTopoCloudSession,
  refreshAfterRejectedAccessToken
} from '../../../topo-profiles/cloud-session/profile-cloud-session-refresh'
import type { RelayAuthContext } from './relay-auth-identity'
import type { E2EEKeypair } from '../../rpc/server/pairing/e2ee-keypair'
import { deriveRelayHostId } from '../director/relay-http-client'
import { soloRelayAuthContext } from '../relay-host-key-authorization'

export async function readRelayAuthContext(
  authConfig: TopoCloudAuthConfig,
  userDataPath: string,
  rejectedAccessToken?: string
): Promise<RelayAuthContext | null> {
  const active = ensureActiveTopoProfile(userDataPath)
  if (!active.profile.cloud) {
    return null
  }
  let session = await readFreshTopoCloudSession(authConfig, active, userDataPath)
  if (session.status === 'found' && session.session.accessToken === rejectedAccessToken) {
    // The local clock may call an expired token fresh; the server's 401 outranks it.
    const refreshed = await refreshAfterRejectedAccessToken(
      authConfig,
      active,
      userDataPath,
      session.session
    )
    session = refreshed.status === 'skipped' ? session : refreshed
  }
  if (session.status !== 'found') {
    return null
  }
  // Refresh/org selection can change linkage; derive identity from post-refresh profile state.
  const refreshed = ensureActiveTopoProfile(userDataPath)
  const cloud = refreshed.profile.cloud
  if (!cloud || refreshed.profile.id !== active.profile.id) {
    return null
  }
  return {
    identity: {
      userId: cloud.userId,
      profileId: cloud.cloudProfileId,
      organizationId: cloud.activeOrgId ?? ''
    },
    accessToken: session.session.accessToken,
    relayEntitled: session.session.capabilities.flags['relay.use'] === true
  }
}

/** Solo relays authenticate as the host key; hosted relays read the signed-in Topo Cloud session.
 *  Auto takes the session when it grants relay.use and falls back to the host key otherwise. */
export function relayAuthContextReader(
  options: { authConfig: TopoCloudAuthConfig; userDataPath: string },
  keypair: E2EEKeypair
): (rejectedAccessToken?: string) => Promise<RelayAuthContext | null> {
  const hostKeyContext = (): RelayAuthContext =>
    soloRelayAuthContext(deriveRelayHostId(keypair.publicKey))
  return async (rejectedAccessToken) => {
    const mode = options.authConfig.relayAuthMode
    if (mode === 'host-key') {
      return hostKeyContext()
    }
    const session = await readRelayAuthContext(
      options.authConfig,
      options.userDataPath,
      rejectedAccessToken
    )
    return mode === 'auto' && !session?.relayEntitled ? hostKeyContext() : session
  }
}
