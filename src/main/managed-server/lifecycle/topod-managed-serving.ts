// Restart only proven-stopped slots; unverifiable serving state never proves terminal exit.
import { endTopodLaunchBlockStreaksOn } from '../activation/topod-launch-blocked'
import type { KnownRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import type { SshHostWriteBlock, SshTarget } from '#shared/remote-runtime/ssh/ssh-types'
import { errorMessage } from '#shared/errors/error-message'
import { topodBoundPort } from './topod-managed-bound-port'
import type { TopodSlotOptions } from '../activation/topod-recovery-slot'
import { managedTopodSlot } from './topod-managed-runtime-context'
import { resolveTopodRemoteContext } from '../install/topod-remote-context'
import type { TopodHostTransport } from '../install/topod-host-transport'
import { forgetStoppedRepair, hostWriteBlockOf, stoppedRepairBlock } from './topod-host-write-block'
import { TopodProgramMissingError } from '../install/topod-remote-build-hash'
import { TOPOD_RUNTIME_UNUSABLE_EXIT_CODE } from '../install/topod-remote-runtime'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import {
  getManagedTopodCrashLoopBrake,
  wakeManagedTopodUnlessCrashLooping
} from './topod-managed-crash-loop'
import { getManagedTopodStartListener } from './topod-managed-start-listener'
import { onForgetManagedTopodAutomaticFailures } from './topod-managed-loaded-state'
import { onRuntimeEnvironmentRemoved } from '../../runtime/environments/catalog/runtime-environment-removal-hooks'

export type TopodManagedServing =
  | { state: 'serving' }
  /** Forwards must follow the restarted server's bound port. */
  | { state: 'started'; boundPort: number | null }
  | {
      state: 'unverifiable'
      detail: string
      programMissing?: true
      hostWrites?: SshHostWriteBlock
      notStarted?: true
    }

export type TopodManagedServingInput = {
  environment: KnownRuntimeEnvironment
  target: SshTarget
  connection: TopodHostTransport
  remotePort: number
  probe: (environment: KnownRuntimeEnvironment, timeoutMs: number) => Promise<boolean>
  answeredAt?: (environmentId: string) => number | null
}

export const MANAGED_TOPOD_FENCED_DETAIL =
  'An update, rollback or recovery holds this host; it was not started.'

export const MANAGED_TOPOD_NOT_ACTIVATED_DETAIL = 'This host has no activated Topo server to start.'

const PROBE_TIMEOUT_MS = 5_000
// Share connect/tunnel verdicts only for the same transport and port; reboots/rebinds need fresh checks.
const VERDICT_REUSE_MS = 5_000
// Recent control-socket pongs prove serving; stop/reboot/rebind closes that socket.
const LIVE_ANSWER_PROOF_MS = 20_000

type ServingTransport = { connection: TopodHostTransport; generation: number; remotePort: number }
// Reconnected transports need fresh checks instead of inheriting dropped-connection failures.
type ServingCheck = ServingTransport & {
  check: Promise<TopodManagedServing>
  settledAt?: number
  missing: MissingProgram
}
/** Failed starts in a row, on one transport, of a server whose files will not be installed again. */
type MissingProgram = { failures: number; detail: string; note?: NotServingNote }
type NotServingNote = { programMissing: true } | { notStarted: true }
// More than one, because a Bun host may still move to its Node server on the next try.
const MISSING_PROGRAM_STARTS = 3
const checks = new Map<string, ServingCheck>()

function sameTransport(a: ServingTransport, b: ServingTransport): boolean {
  return (
    a.connection === b.connection && a.generation === b.generation && a.remotePort === b.remotePort
  )
}
export function ensureManagedTopodServing(
  input: TopodManagedServingInput,
  now: () => number = Date.now
): Promise<TopodManagedServing> {
  const id = input.environment.id
  const transport: ServingTransport = {
    connection: input.connection,
    generation: input.connection.getConnectGeneration(),
    remotePort: input.remotePort
  }
  const entry = checks.get(id)
  if (
    entry &&
    sameTransport(entry, transport) &&
    (entry.settledAt === undefined || now() - entry.settledAt < VERDICT_REUSE_MS)
  ) {
    return entry.check
  }
  const answeredAt = input.answeredAt?.(id) ?? null
  const answerAge = answeredAt === null ? null : now() - answeredAt
  // Clock rollback must not extend the proof window.
  if (
    answeredAt !== null &&
    answerAge !== null &&
    answerAge >= 0 &&
    answerAge < LIVE_ANSWER_PROOF_MS
  ) {
    getManagedTopodCrashLoopBrake().noteServing(id, answeredAt)
    endTopodLaunchBlockStreaksOn(transport.connection)
    forgetFailedStarts(input.connection, entry?.missing)
    getManagedTopodStartListener()?.answered(input.target, id)
    return Promise.resolve({ state: 'serving' })
  }
  const missing =
    entry && sameTransport(entry, transport) ? entry.missing : { failures: 0, detail: '' }
  const next: ServingCheck = { ...transport, missing, check: checkAndStart(input, missing) }
  checks.set(id, next)
  void next.check.then(
    () => {
      next.settledAt = now()
    },
    () => {
      next.settledAt = -Infinity
    }
  )
  return next.check
}

/** The files are gone and will not be installed again on this SSH connection, so nothing more is asked of the host. */
export function managedTopodProgramGivenUp(
  environmentId: string,
  connection: TopodHostTransport
): boolean {
  const entry = checks.get(environmentId)
  return (
    entry !== undefined &&
    entry.connection === connection &&
    entry.generation === connection.getConnectGeneration() &&
    entry.missing.failures >= MISSING_PROGRAM_STARTS
  )
}

/** An explicit Connect must not reuse a cached verdict from before it. */
export function forgetManagedTopodServingVerdict(environmentId: string): void {
  checks.delete(environmentId)
}

onForgetManagedTopodAutomaticFailures((_userDataPath, environmentId) =>
  forgetManagedTopodServingVerdict(environmentId)
)
onRuntimeEnvironmentRemoved(forgetManagedTopodServingVerdict)

/** The server answers or has started, so why earlier starts failed explains nothing that happens next. */
function forgetFailedStarts(connection: TopodHostTransport, missing?: MissingProgram): void {
  forgetStoppedRepair(connection)
  if (missing) {
    missing.failures = 0
  }
}

async function checkAndStart(
  input: TopodManagedServingInput,
  missing: MissingProgram
): Promise<TopodManagedServing> {
  if (await input.probe(input.environment, PROBE_TIMEOUT_MS)) {
    getManagedTopodCrashLoopBrake().noteServing(input.environment.id)
    endTopodLaunchBlockStreaksOn(input.connection)
    getManagedTopodStartListener()?.answered(input.target, input.environment.id)
    forgetFailedStarts(input.connection, missing)
    return { state: 'serving' }
  }
  if (missing.failures >= MISSING_PROGRAM_STARTS) {
    // Only a new connection tries again, so no more starts are sent to this host.
    const stopped = {
      state: 'unverifiable',
      detail: missing.detail,
      ...missing.note,
      ...hostWritesNote(stoppedRepairBlock(input.connection))
    } as const
    getManagedTopodStartListener()?.settled(input.target, input.environment.id, stopped)
    return stopped
  }
  let starting = false
  // Braked hosts publish why they were not started.
  const braked = getManagedTopodCrashLoopBrake().engaged(input.environment.id)
  const woken = await wakeIfStopped(input, missing, () => {
    starting = true
    getManagedTopodStartListener()?.starting(input.target)
  })
  const serving: TopodManagedServing =
    woken.state === 'unverifiable'
      ? { ...hostWritesNote(stoppedRepairBlock(input.connection)), ...woken }
      : woken
  // A missing program or a host without write access fails before a start is announced, and nobody would learn of it.
  const explained =
    serving.state === 'unverifiable' && Boolean(serving.programMissing || serving.hostWrites)
  if (starting || braked || explained) {
    getManagedTopodStartListener()?.settled(input.target, input.environment.id, serving)
  }
  return serving
}

function hostWritesNote(block: SshHostWriteBlock | null): { hostWrites?: SshHostWriteBlock } {
  return block ? { hostWrites: block } : {}
}

async function wakeIfStopped(
  input: TopodManagedServingInput,
  missing: MissingProgram,
  onStarting: () => void
): Promise<TopodManagedServing> {
  const label = input.target.label
  try {
    const context = await resolveTopodRemoteContext(input.target, input.connection)
    const wake = await wakeManagedTopodUnlessCrashLooping(
      input.environment.id,
      label,
      managedTopodSlot(context, input.remotePort),
      onStarting
    )
    if (wake.outcome === 'crash-loop') {
      return { state: 'unverifiable', detail: wake.detail }
    }
    if (wake.outcome === 'started') {
      forgetFailedStarts(input.connection, missing)
      const idle = wake.readiness.health?.previousIdleStop
      const cause = idle
        ? `it had stopped after idling at ${idle.stoppedAt}`
        : 'it had stopped without an idle-stop record (crash, signal or host restart)'
      console.info(`[ssh] Started the managed Topo server on ${label}; ${cause}.`)
      return { state: 'started', boundPort: topodBoundPort(wake.readiness) }
    }
    // A live unanswered process may still be starting; never restart it.
    if (wake.outcome === 'serving') {
      // A live PID alone does not prove the server answers.
      if (await input.probe(input.environment, PROBE_TIMEOUT_MS)) {
        getManagedTopodCrashLoopBrake().noteServing(input.environment.id)
        endTopodLaunchBlockStreaksOn(input.connection)
        forgetFailedStarts(input.connection, missing)
        return { state: 'serving' }
      }
      if (await leaveSilentBunServer(managedTopodSlot(context, input.remotePort), label)) {
        return await wakeIfStopped(input, missing, onStarting)
      }
      const detail = 'This host’s Topo server process is live but is not answering.'
      console.warn(`[ssh] The managed Topo server on ${label} is not answering: ${detail}`)
      return { state: 'unverifiable', detail }
    }
    const detail = wake.outcome === 'recovery-refused' ? wake.reason : wakeRefusal(wake.outcome)
    console.warn(`[ssh] The managed Topo server on ${label} is not answering: ${detail}`)
    return { state: 'unverifiable', detail }
  } catch (error) {
    console.warn(`[ssh] Could not start the managed Topo server on ${label}:`, error)
    const detail = errorMessage(error)
    const gone = error instanceof TopodProgramMissingError ? error : null
    missing.failures = gone?.repairSpent ? missing.failures + 1 : 0
    missing.detail = detail
    missing.note = gone?.nodeProgram === 'kept' ? { notStarted: true } : { programMissing: true }
    const noNode =
      Boolean(gone?.nodeProgram) ||
      (isSshCommandExitError(error) && error.exitCode === TOPOD_RUNTIME_UNUSABLE_EXIT_CODE)
    return {
      state: 'unverifiable',
      detail,
      ...hostWritesNote(hostWriteBlockOf(error)),
      ...(noNode ? { notStarted: true as const } : {}),
      ...(missing.failures >= MISSING_PROGRAM_STARTS ? missing.note : {})
    }
  }
}

export async function leaveSilentBunServer(
  slot: TopodSlotOptions,
  label: string
): Promise<boolean> {
  try {
    const { leaveFailedBunServer } = await import('./topod-bun-departure')
    const left = await leaveFailedBunServer(slot, {
      reason: 'It was running but stopped answering.',
      silent: true
    })
    if (left) {
      console.warn(`[topod] The Bun server on ${label} stopped answering; running the Node server.`)
    }
    return left
  } catch (error) {
    console.warn(`[topod] Could not move ${label} to its Node server:`, error)
    return false
  }
}

function wakeRefusal(outcome: 'not-activated' | 'unverifiable' | 'fenced'): string {
  switch (outcome) {
    case 'fenced':
      return MANAGED_TOPOD_FENCED_DETAIL
    case 'not-activated':
      return MANAGED_TOPOD_NOT_ACTIVATED_DETAIL
    case 'unverifiable':
      return 'Whether the server process is still running could not be proven, so it was not started.'
  }
}
