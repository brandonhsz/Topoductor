// Whether phones signed in to this Topo account may open its computers: Topo Cloud's per-account
// switch, read from the signed-in session. Off, signed out or before the session loads: nothing runs.
import { TOPO_CLOUD_PHONE_SIGN_IN_FLAG } from '../../shared/topo-profiles/topo-cloud-capabilities'
import { isActiveCloudFlagOn } from '../topo-profiles/cloud-auth/active-team-capabilities'

export function phoneSignInOn(): boolean {
  return isActiveCloudFlagOn(TOPO_CLOUD_PHONE_SIGN_IN_FLAG)
}
