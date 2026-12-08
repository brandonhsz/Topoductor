import {
  automationInputWaitTimeoutMs,
  type AutomationRunInputRequest
} from '../../../shared/automations/history/automation-run'
import { automationRunFailure } from '../../../shared/automations/history/automation-run-failure-copy'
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
    this.deadline = setTimeout(
      () => this.expire(this.deadlineObservation()),
      Math.max(1, this.deadlineAt - Date.now())
    )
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
