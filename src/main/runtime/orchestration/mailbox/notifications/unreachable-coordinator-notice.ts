import type { MessageRow, MessageType } from '../../db/orchestration-records'
import type { StructuredMailboxCustody } from '../routing/structured-session-mail-target'

/** Results a coordinator is woken for; questions and gates already wait in the worker. */
const RESULT_TYPES = ['worker_done', 'escalation'] satisfies MessageType[]

function isResultType(type: string): boolean {
  return RESULT_TYPES.some((resultType) => resultType === type)
}

/** Long enough for restored terminals and chats to reattach after a restart. */
export const UNREACHABLE_COORDINATOR_GRACE_MS = 60_000

type UnreachableCoordinatorNoticeDependencies = {
  /** Unread mail of these types; empty when there is no database. */
  getUnreadMessages: (
    mailboxHandle: string,
    types: MessageType[]
  ) => readonly Pick<MessageRow, 'id' | 'type' | 'subject'>[]
  /** The live terminal Run mail would be typed into, or null. */
  resolveTerminal: (mailboxHandle: string) => unknown
  custody: (mailboxHandle: string) => StructuredMailboxCustody
  hasWaiters: (mailboxHandle: string) => boolean
  notify: (notice: { title: string; body: string }) => void
  graceMs?: number
}

/**
 * Run results stay durable in `run:<id>` whatever happens to the coordinator. When no terminal,
 * chat or waiter can take them after the grace, tell the user once per message how to read or adopt them.
 */
export class UnreachableCoordinatorNotice {
  private readonly pending = new Set<string>()
  private readonly notified = new Set<string>()

  constructor(private readonly deps: UnreachableCoordinatorNoticeDependencies) {}

  observeArrival(mailboxHandle: string, messageType: string | undefined): void {
    if (
      !mailboxHandle.startsWith('run:') ||
      (messageType !== undefined && !isResultType(messageType)) ||
      this.pending.has(mailboxHandle)
    ) {
      return
    }
    // A reachable coordinator takes its mail; arm nothing for it.
    try {
      if (!this.isUnreachable(mailboxHandle)) {
        return
      }
    } catch {
      return
    }
    this.pending.add(mailboxHandle)
    const timer = setTimeout(() => {
      this.pending.delete(mailboxHandle)
      try {
        this.check(mailboxHandle)
      } catch (error) {
        console.warn('[orchestration] unreachable coordinator check failed', error)
      }
    }, this.deps.graceMs ?? UNREACHABLE_COORDINATOR_GRACE_MS)
    timer.unref?.()
  }

  /** Returns the ids of the messages it told the user about. */
  check(mailboxHandle: string): string[] {
    if (!this.isUnreachable(mailboxHandle)) {
      return []
    }
    const unread = this.deps
      .getUnreadMessages(mailboxHandle, [...RESULT_TYPES])
      .filter((message) => !this.notified.has(message.id))
    if (unread.length === 0) {
      return []
    }
    for (const message of unread) {
      this.notified.add(message.id)
    }
    const runId = mailboxHandle.slice('run:'.length)
    const finished = unread.filter((message) => message.type === 'worker_done').length
    this.deps.notify({
      title: finished > 0 ? 'Delegated work finished' : 'Delegated work needs attention',
      body: `${unread.map((message) => message.subject).join('; ')}. The agent that started it is gone. In any agent, run "topo orchestration run-use --id ${runId}" then "topo orchestration check" to take it over, or "topo orchestration inbox --terminal ${mailboxHandle}" to read it.`
    })
    return unread.map((message) => message.id)
  }

  private isUnreachable(mailboxHandle: string): boolean {
    if (this.deps.hasWaiters(mailboxHandle) || this.deps.resolveTerminal(mailboxHandle)) {
      return false
    }
    // Unverifiable custody is not proof the coordinator is gone.
    return this.deps.custody(mailboxHandle) === 'elsewhere'
  }
}
