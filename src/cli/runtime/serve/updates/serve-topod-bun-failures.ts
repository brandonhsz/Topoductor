/** Records a supervised Bun server's failures and offers its Node partner in its place. */
import { errorMessage } from '../../../../shared/errors/error-message'
import {
  topodRuntimePairOf,
  type TopodBunFailure,
  type TopodRuntimeFallbackState
} from '../../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import type { TopodPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import type { TopodHostTransport } from '../../../../main/managed-server/install/topod-host-transport'
import {
  computeRemoteInstallDir,
  noteTopodBunFailure,
  TOPOD_INSTALL_MODEL,
  readRemoteTopodBuildHash
} from '../../../../main/managed-server/topod-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { writePendingTopodActivationIntent } from './serve-topod-pending-intent'

export type RejectedTopodCandidate = { intent: TopodPendingActivationIntent; reason: string }

type SupervisedBunFailures = {
  note: (
    version: string,
    failure: TopodBunFailure
  ) => Promise<{ state: TopodRuntimeFallbackState; leavesBun: boolean } | null>
  requestNodeCandidate: (rejected: RejectedTopodCandidate) => Promise<boolean>
  /** This run's verdict, only while a full disk keeps it from being saved. */
  unsavedVerdict: () => TopodRuntimeFallbackState['failed']
}

export function trackSupervisedBunFailures(options: {
  userDataPath: string
  conn: TopodHostTransport
  host: RemoteHostPlatform
  log: (line: string) => void
}): SupervisedBunFailures {
  const { userDataPath, conn, host, log } = options
  let unsaved: TopodRuntimeFallbackState | null = null

  const note = async (
    version: string,
    failure: TopodBunFailure
  ): Promise<{ state: TopodRuntimeFallbackState; leavesBun: boolean } | null> => {
    let saved = true
    try {
      const noted = await noteTopodBunFailure(
        { conn, host, remoteHome: userDataPath },
        version,
        failure,
        (error) => {
          saved = false
          log(`[serve] Could not save the server's runtime choice: ${errorMessage(error)}`)
        },
        unsaved
      )
      unsaved = saved ? null : (noted?.state ?? unsaved)
      if (noted?.leavesBun) {
        log(`[serve] Bun server ${version} failed on this host: ${failure.reason}`)
      }
      return noted
    } catch (error) {
      log(`[serve] Could not read the server's runtime choice: ${errorMessage(error)}`)
      return null
    }
  }

  /** The update itself is still wanted, so the same version's Node build is tried before the old one restarts. */
  const requestNodeCandidate = async (rejected: RejectedTopodCandidate): Promise<boolean> => {
    const { intent, reason } = rejected
    const noted = await note(intent.candidateVersion, { kind: 'conclusive', reason })
    const pair = noted && topodRuntimePairOf(noted.state, intent.candidateVersion)
    if (!pair) {
      return false
    }
    try {
      const nodeDir = computeRemoteInstallDir(TOPOD_INSTALL_MODEL, userDataPath, pair.node)
      const buildHash = await readRemoteTopodBuildHash({ conn, host }, nodeDir)
      await writePendingTopodActivationIntent(userDataPath, {
        ...intent,
        candidateVersion: pair.node,
        buildHash
      })
      return true
    } catch (error) {
      log(`[serve] Node server ${pair.node} could not be tried: ${errorMessage(error)}`)
      return false
    }
  }

  return { note, requestNodeCandidate, unsavedVerdict: () => unsaved?.failed ?? null }
}
