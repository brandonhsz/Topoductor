import { endTopodLaunchBlockStreaksOn } from './topod-launch-blocked'
import { evaluateTopodActivation, type TopodActivationExpectation } from './topod-activation-gate'
import {
  topodLivenessProbeCommand,
  parseTopodLiveness,
  type TopodLaunchSpec,
  type TopodReadinessParse
} from '../install/launch/topod-remote-launch'
import {
  execTopodRemote,
  readTopodRemote,
  launchTopodAndAwaitReadiness,
  type TopodRemoteExecTarget
} from '../install/topod-remote-runtime-control'
import {
  parseTopodReadinessWaitOutput,
  readTopodReadinessNowCommand
} from '../install/launch/topod-remote-readiness-wait'
import type { ServeReadiness } from '../../server/serve-readiness'
import { withTopodLogTail } from '../install/topod-remote-log-tail'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export const TOPOD_ACTIVE_PROBE_SECTION_END = '__TOPO_ACTIVE_PROBE_END__'

type TopodReadinessFailureVerdict = 'exited' | 'unverifiable' | 'rejected'

export class TopodActiveReadinessError extends Error {
  constructor(
    readonly verdict: TopodReadinessFailureVerdict,
    message: string
  ) {
    super(message)
    this.name = 'TopodActiveReadinessError'
  }
}

/** A launched topod that did not publish acceptable readiness; inspection failures stay the base error. */
export class TopodLaunchReadinessError extends TopodActiveReadinessError {
  constructor(
    verdict: TopodReadinessFailureVerdict,
    message: string,
    /** A setup deferral code, when the host proved why the launch failed. */
    readonly code?: string
  ) {
    super(verdict, message)
    this.name = 'TopodLaunchReadinessError'
  }
}

function gatedReadiness(
  parsed: TopodReadinessParse,
  expectation: TopodActivationExpectation,
  label: string
): ServeReadiness {
  const readiness = parsed.state === 'ready' ? parsed.readiness : null
  const verdict = evaluateTopodActivation(readiness, expectation)
  if (verdict.decision === 'reject') {
    throw new TopodActiveReadinessError(
      'rejected',
      `${label} failed its readiness check: ${verdict.reason}`
    )
  }
  if (!readiness) {
    throw new TopodActiveReadinessError(
      'rejected',
      `${label} passed activation without a readiness payload.`
    )
  }
  const coverage = topodDaemonCoverageRefusal(readiness)
  if (coverage) {
    throw new TopodActiveReadinessError('rejected', `${label} ${coverage}`)
  }
  return readiness
}

/** Require PTY self-test coverage, or handshake on platforms that cannot spawn-probe. Older slots without coverage metadata retain the identity-only gate. */
function topodDaemonCoverageRefusal(readiness: ServeReadiness): string | null {
  const health = readiness.health
  const coverage = health?.terminalDaemon?.selfTest?.coverage
  if (!health || coverage === undefined || coverage === 'pty-spawn') {
    return null
  }
  if (coverage === 'handshake' && health.platform === 'win32') {
    return null
  }
  return (
    `reported terminal-daemon coverage '${String(coverage)}', which does not prove a PTY can ` +
    `be created on ${health.platform}.`
  )
}

/** POSIX: liveness then readiness in one exec; each earlier section ends with a marker on its own line. */
export function topodActiveProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  ...further: string[]
): string {
  return [
    topodLivenessProbeCommand(host, remoteInstallDir),
    readTopodReadinessNowCommand(host, remoteInstallDir),
    ...further
  ].join(`\nprintf '\\n%s\\n' ${TOPOD_ACTIVE_PROBE_SECTION_END}\n`)
}

/** An answer cut short (or of any other shape) proves nothing about the process. */
export function topodActiveProbeSections(
  output: string,
  count: number,
  fullVersion: string
): string[] {
  const sections = output.split(`\n${TOPOD_ACTIVE_PROBE_SECTION_END}\n`)
  if (sections.length !== count) {
    throw new TopodActiveReadinessError(
      'unverifiable',
      `topod ${fullVersion} process state is unverifiable.`
    )
  }
  return sections
}

export async function probeActiveTopodReadiness(
  target: TopodRemoteExecTarget & { remoteInstallDir: string },
  expectation: TopodActivationExpectation
): Promise<ServeReadiness> {
  const { host, remoteInstallDir } = target
  let readinessOutput: string
  if (isWindowsRemoteHost(host)) {
    // Each Windows probe is its own powershell.exe command line.
    assertActiveTopodLive(
      await execTopodRemote(target, topodLivenessProbeCommand(host, remoteInstallDir)),
      expectation
    )
    readinessOutput = await execTopodRemote(
      target,
      readTopodReadinessNowCommand(host, remoteInstallDir)
    )
  } else {
    const [liveness = '', readiness = ''] = topodActiveProbeSections(
      await readTopodRemote(target, topodActiveProbeCommand(host, remoteInstallDir)),
      2,
      expectation.fullVersion
    )
    assertActiveTopodLive(liveness, expectation)
    readinessOutput = readiness
  }
  const readiness = activeTopodReadinessFromOutput(host, readinessOutput, expectation)
  // The active slot is live and ready: an earlier run of launch refusals on this host is over.
  endTopodLaunchBlockStreaksOn(target.conn)
  return readiness
}

/** Throws unless the liveness probe's answer proves the active slot's process is running. */
export function assertActiveTopodLive(
  livenessOutput: string,
  expectation: TopodActivationExpectation
): void {
  const liveness = parseTopodLiveness(livenessOutput)
  if (liveness === 'DEAD') {
    throw new TopodActiveReadinessError(
      'exited',
      `topod ${expectation.fullVersion} is recorded active but its process has exited.`
    )
  }
  if (liveness === 'NEVER_LAUNCHED') {
    throw new TopodActiveReadinessError(
      'exited',
      `topod ${expectation.fullVersion} is recorded active but was never started from its install directory.`
    )
  }
  if (liveness !== 'LIVE') {
    throw new TopodActiveReadinessError(
      'unverifiable',
      `topod ${expectation.fullVersion} process state is unverifiable.`
    )
  }
}

export function activeTopodReadinessFromOutput(
  host: RemoteHostPlatform,
  readinessOutput: string,
  expectation: TopodActivationExpectation
): ServeReadiness {
  return gatedReadiness(
    parseTopodReadinessWaitOutput(host, readinessOutput),
    expectation,
    'The active topod'
  )
}

/** Accept recovery/rollback launches only when they prove the expected build. */
export async function launchTopodSlotAndAwaitReadiness(
  target: TopodRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: TopodLaunchSpec,
  expectation: TopodActivationExpectation
): Promise<ServeReadiness> {
  const parsed = await launchTopodAndAwaitReadiness(target, spec)
  try {
    return gatedReadiness(parsed, expectation, `topod ${spec.fullVersion}`)
  } catch (error) {
    if (!(error instanceof TopodActiveReadinessError)) {
      throw error
    }
    const message = await withTopodLogTail(target, spec.remoteInstallDir, error.message)
    throw new TopodLaunchReadinessError(error.verdict, message)
  }
}
