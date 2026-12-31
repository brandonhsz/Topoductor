/**
 * A supervised standalone server's generations: which build boots and how a cutover it asked for is
 * settled.
 */
import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@topo/process-host'
import type { ProcessSpec } from '@topo/process-host/process-spec'
import {
  createLocalTopodHostTransport,
  getRemoteHostPlatform
} from '../../../../main/managed-server/topod-serve-update-runtime'
import { errorMessage } from '#shared/errors/error-message'
import type { TopodBunFailure } from '../../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { redactingSpawn, shouldRedactSupervisedStdout } from '../startup/serve-pairing-redaction'
import { serveSignalExitError } from '../startup/serve-signal-exit-diagnostic'
import { supervisedStopSignal } from '../supervision/serve-supervised-stop'
import { standbyDelayMs } from '../supervision/serve-supervisor-brake'
import { executeSupervisedTopodCutover } from './serve-topod-activation'
import type { RunningTopodCandidate } from './serve-topod-cutover-result'
import { stopServeChildAndWait } from './serve-topod-candidate-launch'
import { trackSupervisedBunFailures } from './serve-topod-bun-failures'
import { bunServerFailure, watchBunServerAnswers } from './serve-topod-bun-watch'
import { requestTopodGoBack } from './serve-topod-go-back'
import { writeTopodUpdateFailureNotice, type ServeChildExit } from './serve-topod-pending-intent'
import { reexecSupervisorIntoSlot } from './serve-topod-slot-reexec'
import type {
  ResolvedActiveTopodSlot,
  SupervisedTopodBootBlocked
} from './serve-topod-slot-resolution'
import { selectSupervisedTopodBoot } from './serve-topod-slot-selection'
import { readSupervisedTopodBase } from './serve-topod-supervised-base'
import { superviseForegroundServe } from './serve-update-supervisor'

export type SupervisedTopodOutcome =
  /** The exit is an ordinary one for the service loop to judge. */
  | 'none'
  | 'stop'
  /** Failed foreground cutover or blocked boot that must exit nonzero instead of 0. */
  | 'failed'
  /** Start the next generation now, without counting a failure. */
  | 'again'
  | 'activated'

export type SupervisedTopodUpdate = {
  /** Runs one server generation to its exit and settles the cutover it asked for, if any. */
  runGeneration: (appImageRelaunchTarget: string | null) => Promise<number>
  /** Returns to the build a recent update replaced; true once that build serves this profile's current state. */
  goBack: (failure: string) => Promise<boolean>
  /** What the last generation's exit means; read once per run. */
  takeOutcome: () => SupervisedTopodOutcome
  /** Stops and waits for a committed server no generation has taken over yet, so a stop leaves none behind. */
  close: () => Promise<void>
}

type CutoverOptions = Parameters<typeof executeSupervisedTopodCutover>[0]

export function createSupervisedTopodUpdate(
  options: Omit<CutoverOptions, 'exit' | 'log'> & {
    /** Starts the selected slot, or the base build for null, owned over IPC; `onChild` sees the process it spawned. */
    serve: (
      slot: ResolvedActiveTopodSlot | null,
      onChild: (child: ChildProcess) => void,
      appImageRelaunchTarget: string | null
    ) => Promise<number>
    log?: (line: string) => void
    random?: () => number
    selectBoot?: typeof selectSupervisedTopodBoot
    reexec?: typeof reexecSupervisorIntoSlot
    cutover?: typeof executeSupervisedTopodCutover
  }
): SupervisedTopodUpdate {
  const { appRoot, userDataPath, conn, host } = options
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`))
  const random = options.random ?? Math.random
  const stopped = (): boolean => supervisedStopSignal().aborted
  let outcome: SupervisedTopodOutcome = 'none'
  let adopt: RunningTopodCandidate | null = null
  let blockedAttempt = 0
  const bunFailures = trackSupervisedBunFailures({ userDataPath, conn, host, log })

  const pause = (ms: number, until: AbortSignal): Promise<void> =>
    new Promise((resolvePause) => {
      const done = (): void => {
        clearTimeout(timer)
        until.removeEventListener('abort', done)
        resolvePause()
      }
      const timer = setTimeout(done, ms)
      until.addEventListener('abort', done, { once: true })
      if (until.aborted) {
        done()
      }
    })

  /** Runs after every exit, even a signal or a stop, so a refusal can clear any pending request on the record instead of leaving it. */
  const settle = async (exit: ServeChildExit): Promise<void> => {
    const result = await (options.cutover ?? executeSupervisedTopodCutover)({
      ...options,
      exit,
      log
    })
    switch (result.kind) {
      case 'none':
        return
      case 'activated':
        adopt = result.running
        outcome = 'activated'
        return
      case 'rolled-back':
        if (
          result.rejected &&
          !stopped() &&
          (await bunFailures.requestNodeCandidate(result.rejected))
        ) {
          return settle(exit)
        }
        outcome = 'again'
        return
      case 'interrupted':
        outcome = 'stop'
        return
      case 'fenced':
        log(`[serve] Stopping supervision: ${result.reason}`)
        outcome = options.args.supervise === true ? 'stop' : 'failed'
        return
      case 'unresolved':
        log(`[serve] ${result.reason}`)
        outcome = 'again'
    }
  }

  const blocked = async (boot: SupervisedTopodBootBlocked): Promise<number> => {
    log(`[serve] ${boot.diagnostic}`)
    if (options.args.supervise !== true) {
      outcome = 'failed'
      return 1
    }
    if (!boot.retry) {
      outcome = 'stop'
      return 0
    }
    const delayMs = standbyDelayMs(blockedAttempt++, random)
    log(`[serve] Checking the server's activation state again in ${Math.round(delayMs / 1000)}s.`)
    await pause(delayMs, supervisedStopSignal())
    outcome = 'again'
    return 0
  }

  const runGeneration = async (appImageRelaunchTarget: string | null): Promise<number> => {
    outcome = 'none'
    const exit: ServeChildExit = { pid: null, code: null, signal: null }
    const adopted = adopt
    adopt = null
    let bun: { version: string; startedAt: number } | null = null
    let silence: string | null = null
    let endWatch = (): void => {}
    const watch = (child: ChildProcess): void => {
      exit.pid = child.pid ?? null
      child.once('exit', (code, signal) => Object.assign(exit, { code, signal }))
      if (bun) {
        endWatch = watchBunServerAnswers({
          child,
          userDataPath,
          onSilent: (reason) => {
            silence = reason
            void stopServeChildAndWait(child)
          }
        })
      }
    }
    /** Runs after settling: an exit that asked for an update is not a crash. */
    const leaveFailedBun = async (): Promise<void> => {
      endWatch()
      if (!bun || outcome !== 'none' || stopped()) {
        return
      }
      const failure: TopodBunFailure | null = silence
        ? { kind: 'conclusive', reason: silence }
        : bunServerFailure(exit, Date.now() - bun.startedAt)
      if (
        failure &&
        (await bunFailures.note(bun.version, failure))?.leavesBun &&
        options.args.supervise === true
      ) {
        outcome = 'again'
      }
    }
    const currentOutcome = (): SupervisedTopodOutcome => outcome
    let code: number
    try {
      if (adopted) {
        bun = adopted.isBun ? { version: adopted.version, startedAt: adopted.startedAt } : null
        code = await superviseAdopted(adopted, options.spawnChild, watch, exit)
      } else {
        const boot = await (options.selectBoot ?? selectSupervisedTopodBoot)({
          appRoot,
          userDataPath,
          conn,
          host,
          log,
          unsavedVerdict: bunFailures.unsavedVerdict()
        })
        if (stopped()) {
          return 0
        }
        if (boot.kind === 'blocked') {
          return await blocked(boot)
        }
        let slot: ResolvedActiveTopodSlot | null = null
        if (boot.kind === 'active') {
          const moved = (options.reexec ?? reexecSupervisorIntoSlot)({
            slot: boot.supervisor ?? boot.slot,
            baseAppRoot: appRoot
          })
          if (moved.kind === 'blocked') {
            return await blocked(moved)
          }
          if (moved.kind === 'reexeced') {
            outcome = 'stop'
            return 0
          }
          slot = boot.slot
        }
        blockedAttempt = 0
        bun =
          boot.kind === 'active' && boot.supervisor
            ? { version: boot.slot.version, startedAt: Date.now() }
            : null
        code = await options.serve(slot, watch, appImageRelaunchTarget)
        // A refused start has no child; without its code it would count as a Bun crash.
        if (exit.pid === null) {
          exit.code = code
        }
      }
    } catch (error) {
      // A server ended by a signal may still have left a request that must be refused on the record.
      await settle(exit)
      await leaveFailedBun()
      const finalOutcome = currentOutcome()
      if (finalOutcome === 'none') {
        throw error
      }
      return finalOutcome === 'failed' ? 1 : 0
    }
    await settle(exit)
    await leaveFailedBun()
    return currentOutcome() === 'failed' ? 1 : code
  }

  const goBack = async (failure: string): Promise<boolean> => {
    try {
      const target = await requestTopodGoBack({ appRoot, userDataPath, conn, host, log })
      if (target.kind === 'not-an-update' || stopped()) {
        return false
      }
      if (target.kind === 'refused') {
        log(`[serve] Could not go back to the previous Topo: ${target.reason}`)
        return false
      }
      const { intent } = target
      const failed = intent.fromVersion
      log(`[serve] Topo ${failed} keeps failing; going back to ${intent.candidateAppVersion}.`)
      // Before the switch: the server it starts reads this once, as it starts.
      await writeTopodUpdateFailureNotice(
        userDataPath,
        failed,
        `Topo ${failed} kept stopping on this server, so it went back to ${intent.candidateAppVersion}. Last failure: ${failure}`
      )
      const result = await (options.cutover ?? executeSupervisedTopodCutover)({
        ...options,
        exit: { pid: null, code: null, signal: null },
        request: intent,
        log
      })
      if (result.kind !== 'activated') {
        const why = 'reason' in result ? result.reason : 'it did not start either.'
        log(`[serve] Could not go back to ${intent.candidateAppVersion}: ${why}`)
        await writeTopodUpdateFailureNotice(
          userDataPath,
          failed,
          `Topo ${failed} kept stopping on this server. Last failure: ${failure}`
        )
        return false
      }
      adopt = result.running
      return true
    } catch (error) {
      log(`[serve] Could not go back to the previous Topo: ${errorMessage(error)}`)
      return false
    }
  }

  return {
    runGeneration,
    goBack,
    takeOutcome: () => {
      const taken = outcome
      outcome = 'none'
      return taken
    },
    close: async () => {
      const running = adopt
      adopt = null
      if (running) {
        running.handoff.release()
        await stopServeChildAndWait(running.child)
      }
    }
  }
}

/** A committed candidate is already serving: ordinary supervision attaches to it instead of spawning. */
async function superviseAdopted(
  running: RunningTopodCandidate,
  spawnChild: (spec: ProcessSpec) => ChildProcess,
  watch: (child: ChildProcess) => void,
  exit: ServeChildExit
): Promise<number> {
  const { spec, child, handoff } = running
  const ended = handoff.observedExit()
  if (ended) {
    handoff.release()
    Object.assign(exit, { pid: child.pid ?? null, ...ended })
    if (ended.code === null) {
      throw serveSignalExitError(ended.signal)
    }
    return ended.code
  }
  watch(child)
  const supervised = superviseForegroundServe({
    spec,
    spawnChild,
    child,
    handoffPath: null,
    expectedHandoff: null
  })
  handoff.release()
  return supervised
}

/** Composes the update controller for a Linux server tarball or desktop package; returns null for every other install. */
export async function createSupervisedTopodUpdateForLaunch(
  options: Omit<CutoverOptions, 'exit' | 'log' | 'conn' | 'host' | 'spawnChild'> & {
    arch: 'x64' | 'arm64'
    serve: (
      slot: ResolvedActiveTopodSlot | null,
      onChild: (child: ChildProcess) => void,
      appImageRelaunchTarget: string | null
    ) => Promise<number>
  }
): Promise<SupervisedTopodUpdate | null> {
  // Unreadable means a package mid-install: each generation waits for it instead of skipping the slot.
  const base = await readSupervisedTopodBase(options.appRoot, options.userDataPath).catch(
    () => 'package' as const
  )
  if (!base) {
    return null
  }
  const spawnChild = shouldRedactSupervisedStdout(options.args.supervise === true)
    ? redactingSpawn(spawnProcess)
    : spawnProcess
  return createSupervisedTopodUpdate({
    ...options,
    conn: createLocalTopodHostTransport(),
    host: getRemoteHostPlatform(`linux-${options.arch}`),
    spawnChild,
    // A package's supervisor stays put: apt cannot swap its copy, and an AppImage's mount must stay open.
    ...(base === 'package' || base.kind === 'package'
      ? { reexec: () => ({ kind: 'in-slot' as const }) }
      : {})
  })
}
