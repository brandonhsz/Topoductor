import { TOPO_CLOUD_PHONE_SIGN_IN_FLAG } from './topo-cloud-capabilities'
import {
  isTopoCloudTeamFeatureBlocked,
  TOPO_CLOUD_TEAM_POLICY_FLAGS
} from './topo-cloud-team-policy'
import type { TopoProfileAuthStatus } from './topo-profiles'

/** UI only: the account a phone signs in to so it can open this computer; null while phones can't. */
export function phoneSignInEmail(auth: TopoProfileAuthStatus | null): string | null {
  const available =
    auth?.state === 'connected' &&
    auth.capabilities?.flags?.[TOPO_CLOUD_PHONE_SIGN_IN_FLAG] === true &&
    !isTopoCloudTeamFeatureBlocked(auth, TOPO_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  return (available && auth.cloud?.email.trim()) || null
}
