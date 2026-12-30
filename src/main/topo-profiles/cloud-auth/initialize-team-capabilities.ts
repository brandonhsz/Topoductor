import type { TopoProfileSummary } from '../../../shared/topo-profiles/topo-profiles'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'
import { readStoredTeamPolicySession } from '../cloud-session/profile-cloud-session-store'
import { initializeManagedPolicy } from '../managed-policy/managed-policy-state'
import { initializeActiveTeamProfile } from './active-team-capabilities'

export type TeamCapabilitiesLoadStatus = 'known' | 'unknown'

export async function initializeTeamCapabilities(
  userDataPath: string,
  profile: TopoProfileSummary
): Promise<TeamCapabilitiesLoadStatus> {
  await initializeManagedPolicy()
  const finish = initializeActiveTeamProfile(userDataPath, profile)
  if (!profile.cloud) {
    return 'known'
  }
  const session = await readStoredTeamPolicySession(profile.id, userDataPath)
  finish(session)
  return session && sessionBelongsToProfile(session, profile.cloud) ? 'known' : 'unknown'
}
