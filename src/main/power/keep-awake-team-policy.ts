import { TOPO_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/topo-profiles/topo-cloud-team-policy'
import { isTeamFeatureBlocked } from '../topo-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(TOPO_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}
