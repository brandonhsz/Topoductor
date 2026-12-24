import { TOPO_CLOUD_SHARED_HOST_ONE_LINK_FLAG } from '../../../shared/topo-profiles/topo-cloud-capabilities'
import { unshippedTestSwitchOn } from '../../../shared/app-lifecycle/unshipped-test-switch'
import {
  isActiveCloudFlagOn,
  onTeamCapabilitiesInvalidated
} from '../../topo-profiles/cloud-auth/active-team-capabilities'

export const SHARED_HOST_ONE_LINK_TEST_SWITCH = 'TOPO_TEST_SHARED_HOST_ONE_LINK'

/** Off until Topo Cloud says on: as the owner, take lanes; as the teammate, use them. */
export function sharedHostOneLinkOn(): boolean {
  return (
    isActiveCloudFlagOn(TOPO_CLOUD_SHARED_HOST_ONE_LINK_FLAG) ||
    unshippedTestSwitchOn(SHARED_HOST_ONE_LINK_TEST_SWITCH)
  )
}

/** Calls `listener` when it turns off, live. */
export function onSharedHostOneLinkTurnedOff(listener: () => void): () => void {
  let on = sharedHostOneLinkOn()
  return onTeamCapabilitiesInvalidated(() => {
    const was = on
    on = sharedHostOneLinkOn()
    if (was && !on) {
      listener()
    }
  })
}
