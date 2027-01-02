import {
  automationInputWaitTimeoutMs,
  type AutomationRunInputRequest
} from '../../../shared/automations/history/automation-run'
import { automationRunFailure } from '../../../shared/automations/history/automation-run-failure-copy'
import { AWAKE_CLOCK_HEARTBEAT_MS, awakeNow } from '../../power/awake-clock'
import type {
  AutomationRunCompletionObservation,
  AutomationRunObservationOptions
} from './run-completion-watcher'

export type ChatRunInputWait = Pick<
  AutomationRunObservationOptions,
  'onWaitingForInput' | 'inputWaitTimeoutMs'
> & {
  /** A wait already recorded before this observation (a restart): its start still counts. */
  waitingSince?: number
}

type PendingRequest = Omit<AutomationRunInputRequest, 'since'>

/** The chat run's watch deadline, paused while the agent waits on the user, plus that wait's timeout. */
export class ChatRunWatchClock {
  private deadlineAt: number
  private readonly originalDeadlineAt: number
  /** The usage-limit continue's deadline; null while a limit wait suspends the watch. */
  private limitDeadlineAt: number | null | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined
  private waitTimer: ReturnType<typeof setTimeout> | undefined
  private waiting: { request: PendingRequest; since: number } | null = null
  /** A wait recorded before a restart, until the session is first read. */
  private recordedSince: number | undefined
  private readonly waitLimitMs: number

  constructor(
    deadlineAt: number,
    private readonly inputWait: ChatRunInputWait,
    private readonly expire: (observation: AutomationRunCompletionObservation) => void,
    private readonly deadlineObservation: () => AutomationRunCompletionObservation
  ) {
    this.deadlineAt = deadlineAt
    this.originalDeadlineAt = deadlineAt
    this.recordedSince = inputWait.waitingSince
    this.waitLimitMs = inputWait.inputWaitTimeoutMs ?? automationInputWaitTimeoutMs(undefined)
    // A run restored mid-wait keeps its watch paused until the session says otherwise.
    if (this.recordedSince === undefined) {
      this.armDeadline()
    } else {
      this.armWaitTimer(this.recordedSince)
    }
  }

  stop(): void {
    clearTimeout(this.deadline)
    clearTimeout(this.waitTimer)
  }

  report(request: PendingRequest | null): void {
    const restored = this.recordedSince
    this.recordedSince = undefined
    if (restored !== undefined && !request) {
      // Answered while Topo was down.
      this.resume(restored)
      return
    }
    if (!request) {
      if (this.waiting) {
        this.resume(this.waiting.since)
      }
      return
    }
    const current = this.waiting
    if (
      current &&
      current.request.kind === request.kind &&
      current.request.detail === request.detail
    ) {
      return
    }
    const since = current?.since ?? restored ?? Date.now()
    if (!current) {
      clearTimeout(this.deadline)
      this.armWaitTimer(since)
    }
    this.waiting = { request, since }
    this.inputWait.onWaitingForInput?.({ ...request, since })
  }

  /** A usage-limit wait has its own end, and its continue gets the full time again. */
  followLimit(deadlineAt: number | null | undefined): void {
    if (deadlineAt === this.limitDeadlineAt) {
      return
    }
    this.limitDeadlineAt = deadlineAt
    if (deadlineAt === null) {
      clearTimeout(this.deadline)
      return
    }
    this.deadlineAt = deadlineAt ?? this.originalDeadlineAt
    if (!this.waiting && this.recordedSince === undefined) {
      this.armDeadline()
    }
  }

  /** The watch gets back the time it had left when the wait began. */
  private resume(since: number): void {
    this.waiting = null
    clearTimeout(this.waitTimer)
    this.deadlineAt += Date.now() - since
    this.armDeadline()
    this.inputWait.onWaitingForInput?.(null)
  }

  private armDeadline(): void {
    clearTimeout(this.deadline)
    if (this.limitDeadlineAt === null) {
      return
    }
    // An overdue run gets a minute after a restart for its chat's saved result to be read.
    const dueAt = awakeNow() + Math.max(60_000, this.deadlineAt - Date.now())
    const check = (): void => {
      const left = dueAt - awakeNow()
      if (left <= 0) {
        this.expire(this.deadlineObservation())
        return
      }
      // A single long timer would come due while the computer sleeps.
      this.deadline = setTimeout(check, Math.min(left, AWAKE_CLOCK_HEARTBEAT_MS))
    }
    check()
  }

  private armWaitTimer(since: number): void {
    clearTimeout(this.waitTimer)
    this.waitTimer = setTimeout(
      () =>
        this.expire({ status: 'dispatch_failed', ...automationRunFailure('inputWaitTimedOut') }),
      Math.max(1, since + this.waitLimitMs - Date.now())
    )
  }
}
