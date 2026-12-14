// Whether bots are on: the user's setting, unless their Topo Cloud team blocks them. Kept apart from the bot
// catalog so workspace activation and the app rail can read it without importing the catalog (which imports them).
import type { AppState } from '@/store/types'
import {
  isTopoCloudTeamFeatureBlocked,
  TOPO_CLOUD_TEAM_POLICY_FLAGS
} from '../../../shared/topo-profiles/topo-cloud-team-policy'

export function selectBotsEnabled(
  state: Pick<AppState, 'settings' | 'topoProfileAuthStatus'>
): boolean {
  return (
    state.settings?.botsEnabled !== false &&
    !isTopoCloudTeamFeatureBlocked(state.topoProfileAuthStatus, TOPO_CLOUD_TEAM_POLICY_FLAGS.bots)
  )
}
