import { describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/core/bot.test-fixture'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'
import type { BotWorkerNotice } from '../../shared/bots/bot-worker-notice'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { BOT_WORKER_NOTICE_FRESH_MS, BotWorkerNotices } from './bot-worker-notices'

const NOW = 1_000_000_000

type Row = {
  status: string
  retry_of_dispatch_id?: string | null
  follow_up_of_dispatch_id?: string | null
}

function worker(dispatchId: string, overrides: Partial<OrchestrationSessionWorker> = {}) {
  return {
    dispatchId,
    taskId: `task-${dispatchId}`,
    runId: 'run',
    title: `Task ${dispatchId}`,
    agent: 'claude',
    state: 'working',
    liveness: 'live',
    host: 'local',
    worktreeId: 'repo::/wt',
    paneKey: null,
    chatSessionId: null,
    startedAt: NOW - 1000,
    settledAt: null,
    ...overrides
  } satisfies OrchestrationSessionWorker
}

function setup(options: {
  rows: Record<string, Row>
  starters?: Record<string, string>
  workers?: OrchestrationSessionWorker[]
  bot?: Parameters<typeof makeTestBot>[0]
}) {
  const emitted: BotWorkerNotice[] = []
  const readWorkers = vi.fn(async (ids: readonly string[]) =>
    (options.workers ?? Object.keys(options.rows).map((id) => worker(id))).filter((w) =>
      ids.includes(w.dispatchId)
    )
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only getDispatchContextById is read.
  const db = {
    dispatches: { getDispatchContextById: (id: string) => options.rows[id] ?? null }
  } as unknown as OrchestrationDb
  const notices = new BotWorkerNotices({
    db: () => db,
    bots: () => [makeTestBot({ id: 'ticketero', name: 'Ticketero', ...options.bot })],
    starterBotId: (id) => options.starters?.[id] ?? 'ticketero',
    itemOf: async (id) => (id === 'd-item' ? { number: 142, title: 'OP-142 Login roto' } : null),
    readWorkers,
    emit: (notice) => emitted.push(notice),
    now: () => NOW,
    warn: (error) => {
      throw error
    }
  })
  return { notices, emitted, readWorkers }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('BotWorkerNotices', () => {
  it('announces a bot starting a worker once, with its item', async () => {
    const { notices, emitted } = setup({ rows: { 'd-item': { status: 'dispatched' } } })
    notices.dispatchChanged('d-item', 'written')
    notices.dispatchChanged('d-item', 'written')
    await settle()
    notices.dispatchChanged('d-item', 'written')
    await settle()
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toMatchObject({
      kind: 'started',
      botId: 'ticketero',
      botName: 'Ticketero',
      item: { number: 142, title: 'OP-142 Login roto' },
      worker: { dispatchId: 'd-item', worktreeId: 'repo::/wt' }
    })
  })

  it('says nothing for a Dispatch no bot started, or one still pending', async () => {
    const { notices, emitted, readWorkers } = setup({
      rows: { mine: { status: 'dispatched' }, queued: { status: 'pending' } },
      starters: { mine: '' }
    })
    notices.dispatchChanged('mine', 'inserted')
    notices.dispatchChanged('queued', 'inserted')
    await settle()
    expect(emitted).toHaveLength(0)
    expect(readWorkers).not.toHaveBeenCalled()
  })

  it('skips retries, follow-ups and Dispatches started long ago', async () => {
    const { notices, emitted } = setup({
      rows: {
        retry: { status: 'dispatched', retry_of_dispatch_id: 'x' },
        follow: { status: 'dispatched', follow_up_of_dispatch_id: 'x' },
        old: { status: 'dispatched' }
      },
      workers: [worker('old', { startedAt: NOW - BOT_WORKER_NOTICE_FRESH_MS - 1 })]
    })
    for (const id of ['retry', 'follow', 'old']) {
      notices.dispatchChanged(id, 'written')
    }
    await settle()
    expect(emitted).toHaveLength(0)
  })

  it('follows the bot’s switches: starts can be silenced, finishes are opt-in', async () => {
    const silenced = setup({
      rows: { d: { status: 'dispatched' } },
      bot: { notifications: { ...makeTestBot().notifications, workerStarted: false } }
    })
    silenced.notices.dispatchChanged('d', 'written')
    const finishedOff = setup({
      rows: { d: { status: 'completed' } },
      workers: [worker('d', { state: 'completed', settledAt: NOW - 10 })]
    })
    finishedOff.notices.dispatchChanged('d', 'written')
    const finishedOn = setup({
      rows: { d: { status: 'failed' } },
      workers: [worker('d', { state: 'failed', settledAt: NOW - 10 })],
      bot: { notifications: { ...makeTestBot().notifications, workerFinished: true } }
    })
    finishedOn.notices.dispatchChanged('d', 'written')
    await settle()
    expect(silenced.emitted).toHaveLength(0)
    expect(finishedOff.emitted).toHaveLength(0)
    expect(finishedOn.emitted).toMatchObject([{ kind: 'finished', worker: { state: 'failed' } }])
  })

  it('ignores deletions and progress notes', async () => {
    const { notices, readWorkers } = setup({ rows: { d: { status: 'dispatched' } } })
    notices.dispatchChanged('d', 'deleted')
    notices.dispatchChanged('d', 'progress')
    notices.dispatchChanged(null, 'written')
    await settle()
    expect(readWorkers).not.toHaveBeenCalled()
  })
})
