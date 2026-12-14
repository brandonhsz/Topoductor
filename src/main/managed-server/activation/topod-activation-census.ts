/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { TopodDeployOptions } from '../install/topod-remote-deploy'
import type { TopodActivationRecord } from './topod-activation-record'
import { planTopodUpdate, type TopodUpdateForce } from './topod-update-plan'
import {
  isAnsweredTopodTerminalCensus,
  type TopodTerminalCensus,
  UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_TOPOD_DAEMON_PROTOCOL
} from './topod-daemon-protocol-crossing'

export type TopodUpdatePlan = ReturnType<typeof planTopodUpdate>

export function countedLockedRecord(
  options: Pick<TopodDeployOptions, 'censusRecord'>,
  record: TopodActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<TopodDeployOptions, 'censusRecord' | 'census'>,
  record: TopodActivationRecord
): TopodTerminalCensus {
  return countedLockedRecord(options, record) ? options.census : UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: TopodTerminalCensus,
  force: TopodUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    // A stopped incumbent leaves only daemons to rule out, and only the candidate can (#52171).
    census.incumbentStopped === true ||
    (force === true && census.liveSessions === null && isAnsweredTopodTerminalCensus(census))
  )
}

/** Whether a deferral may still clear once the candidate names the live daemons. */
export function awaitsCandidateDaemonProbe(
  census: TopodTerminalCensus,
  plan: TopodUpdatePlan,
  asksCandidate: boolean
): boolean {
  return (
    asksCandidate &&
    plan.action === 'defer' &&
    (plan.code === 'topod_update_daemon_protocol_unverifiable' || census.incumbentStopped === true)
  )
}

export function topodUpdatePlanner(
  record: TopodActivationRecord,
  candidateVersion: string,
  force: TopodUpdateForce | undefined
): (census: TopodTerminalCensus, hostDaemonProtocols?: readonly number[]) => TopodUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planTopodUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_TOPOD_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}
