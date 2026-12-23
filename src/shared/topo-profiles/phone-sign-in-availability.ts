import { TOPO_CLOUD_PHONE_SIGN_IN_FLAG } from './topo-cloud-capabilities'
import {
  isTopoCloudTeamFeatureBlocked,
  TOPO_CLOUD_TEAM_POLICY_FLAGS
} from './topo-cloud-team-policy'
import type { TopoProfileAuthStatus } from './topo-profiles'

/** UI only: whether phones signed in to this account can open this computer. */
export function canPhonesSignInToOpen(auth: TopoProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' &&
    auth.capabilities?.flags[TOPO_CLOUD_PHONE_SIGN_IN_FLAG] === true &&
    !isTopoCloudTeamFeatureBlocked(auth, TOPO_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  )
}
