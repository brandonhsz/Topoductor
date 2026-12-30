import { broadcastToAllWindows } from '../../host/full-window-broadcast-port'
import {
  TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type TopoCloudSignInProgress
} from '../../../shared/topo-profiles/topo-profiles'
import {
  getActiveAgentCliPolicy,
  getActiveManagedAuthGate,
  getActiveManagedOfflineGraceExpiryAt,
  getActiveTeamCapabilities,
  onTeamCapabilitiesInvalidated
} from '../../topo-profiles/cloud-auth/active-team-capabilities'

export function broadcastTopoProfileAuthStatusChanged(): void {
  broadcastToAllWindows(TOPO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
}

const MAX_TIMEOUT_MS = 2_147_483_647

export function broadcastTeamPolicyChanges(): () => void {
  const snapshot = (): string => {
    const team = getActiveTeamCapabilities()
    const gate = getActiveManagedAuthGate()
    return JSON.stringify([
      getActiveAgentCliPolicy(),
      team?.teamPolicy,
      team?.flags,
      team?.receivedAt,
      team?.refreshedAtSource,
      gate?.blocked,
      gate?.reason
    ])
  }
  let previous = snapshot()
  let graceTimer: ReturnType<typeof setTimeout> | undefined

  const scheduleGraceExpiryCheck = (): void => {
    clearTimeout(graceTimer)
    graceTimer = undefined
    const expiryAt = getActiveManagedOfflineGraceExpiryAt()
    if (expiryAt === undefined) {
      return
    }
    const delayMs = Math.min(Math.max(expiryAt - Date.now() + 1_000, 1_000), MAX_TIMEOUT_MS)
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      const next = snapshot()
      if (next !== previous) {
        previous = next
        broadcastTopoProfileAuthStatusChanged()
      }
      scheduleGraceExpiryCheck()
    }, delayMs)
    graceTimer.unref?.()
  }

  const stop = onTeamCapabilitiesInvalidated(() => {
    const next = snapshot()
    if (next !== previous) {
      previous = next
      broadcastTopoProfileAuthStatusChanged()
    }
    scheduleGraceExpiryCheck()
  })
  scheduleGraceExpiryCheck()
  return () => {
    stop()
    clearTimeout(graceTimer)
  }
}

export function broadcastTopoProfileSignInProgressChanged(
  progress: TopoCloudSignInProgress | null
): void {
  broadcastToAllWindows(TOPO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, progress)
}
