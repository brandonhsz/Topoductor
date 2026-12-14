import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MessageRow } from '../../db/orchestration-records'
import type { StructuredMailboxCustody } from '../routing/structured-session-mail-target'
import { UnreachableCoordinatorNotice } from './unreachable-coordinator-notice'

function message(id: string, type: MessageRow['type'], subject: string): MessageRow {
  return {
    id,
    run_id: 'run_1',
    from_handle: 'dispatch:d1',
    to_handle: 'run:run_1',
    subject,
    body: '',
    type,
    priority: 'normal',
    thread_id: null,
    payload: null,
    read: 0,
    sequence: 1,
    created_at: '2026-01-01T00:00:00Z',
    delivered_at: null,
    sender_pane_key: null,
    whole_offer_operation_id: null
  }
}

function harness(overrides: {
  unread?: MessageRow[]
  terminal?: unknown
  custody?: StructuredMailboxCustody
  waiters?: boolean
}) {
  const unread = overrides.unread ?? [message('msg_1', 'worker_done', 'Task t1 done')]
  const getUnreadMessages = vi.fn((_handle: string, types?: readonly string[]): MessageRow[] =>
    unread.filter((row) => !types || types.includes(row.type))
  )
  const notify = vi.fn()
  const notice = new UnreachableCoordinatorNotice({
    getUnreadMessages,
    resolveTerminal: () => overrides.terminal ?? null,
    custody: () => overrides.custody ?? 'elsewhere',
    hasWaiters: () => overrides.waiters ?? false,
    notify,
    graceMs: 1_000
  })
  return { notice, notify, getUnreadMessages }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('UnreachableCoordinatorNotice', () => {
  it('tells the user how to read or adopt a result whose coordinator is gone, once', async () => {
    vi.useFakeTimers()
    const { notice, notify } = harness({})

    notice.observeArrival('run:run_1', 'worker_done')
    expect(notify).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(notify).toHaveBeenCalledTimes(1)
    const [{ title, body }] = notify.mock.calls[0]
    expect(title).toBe('Delegated work finished')
    expect(body).toContain('Task t1 done')
    expect(body).toContain('topo orchestration run-use --id run_1')
    expect(body).toContain('topo orchestration inbox --terminal run:run_1')

    notice.observeArrival('run:run_1', 'worker_done')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('stays quiet while a terminal, chat or waiter can still take the mail', () => {
    expect(harness({ terminal: { ptyId: 'pty_1' } }).notice.check('run:run_1')).toEqual([])
    expect(
      harness({ custody: { sessionId: 's1', dispatchId: null } }).notice.check('run:run_1')
    ).toEqual([])
    expect(harness({ waiters: true }).notice.check('run:run_1')).toEqual([])
  })

  it('never treats unverifiable custody as a missing coordinator', () => {
    expect(harness({ custody: 'unverifiable' }).notice.check('run:run_1')).toEqual([])
  })

  it('stays quiet when the coordinator took the result during the grace', () => {
    expect(harness({ unread: [] }).notice.check('run:run_1')).toEqual([])
  })

  it('ignores non-Run mailboxes and non-result mail', () => {
    vi.useFakeTimers()
    const { notice, getUnreadMessages } = harness({})
    notice.observeArrival('dispatch:d1', 'worker_done')
    notice.observeArrival('run:run_1', 'status')
    vi.runAllTimers()
    expect(getUnreadMessages).not.toHaveBeenCalled()
  })

  it('reports escalations as needing attention', () => {
    const { notice, notify } = harness({
      unread: [message('msg_2', 'escalation', 'Worker stopped without worker_done')]
    })
    expect(notice.check('run:run_1')).toEqual(['msg_2'])
    expect(notify.mock.calls[0][0].title).toBe('Delegated work needs attention')
  })
})
