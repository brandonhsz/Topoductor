import { useAppStore } from '@/store'
import {
  isTopoCloudTeamFeatureBlocked,
  type TopoCloudTeamFeatureFlag
} from '../../../shared/topo-profiles/topo-cloud-team-policy'

export function useTopoTeamFeatureBlocked(flag: TopoCloudTeamFeatureFlag): boolean {
  return useAppStore((state) => isTopoCloudTeamFeatureBlocked(state.topoProfileAuthStatus, flag))
}
