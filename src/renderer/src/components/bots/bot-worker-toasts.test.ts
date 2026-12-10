import { describe, expect, it } from 'vitest'
import type { BotWorkerNotice } from '../../../../shared/bots/bot-worker-notice'
import { botWorkerToastCopy } from './bot-worker-toasts'

const worker: BotWorkerNotice['worker'] = {
  dispatchId: 'd1',
  taskId: 't1',
  runId: 'r1',
  title: 'Revisar login',
  agent: 'claude',
  state: 'working',
  liveness: 'live',
  host: 'local',
  worktreeId: 'repo::/wt',
  paneKey: null,
  chatSessionId: null,
  startedAt: 1,
  settledAt: null
}

const notice = (overrides: Partial<BotWorkerNotice> = {}): BotWorkerNotice => ({
  kind: 'started',
  botId: 'b1',
  botName: 'Ticketero',
  item: null,
  worker,
  ...overrides
})

describe('botWorkerToastCopy', () => {
  it('names the bot, the item and where the worker runs', () => {
    expect(
      botWorkerToastCopy(
        notice({ item: { number: 12, title: 'OP-142 Login roto' } }),
        'avena.io-panel · op-142'
      )
    ).toEqual({
      title: 'Ticketero started a worker',
      subject: '#12 OP-142 Login roto',
      place: 'avena.io-panel · op-142'
    })
  })

  it('falls back to the task title, and says how a worker ended', () => {
    expect(botWorkerToastCopy(notice(), null).subject).toBe('Revisar login')
    expect(
      botWorkerToastCopy(notice({ kind: 'finished', worker: { ...worker, state: 'failed' } }), null)
        .title
    ).toBe('Ticketero’s worker failed')
    expect(
      botWorkerToastCopy(
        notice({ kind: 'finished', worker: { ...worker, state: 'completed' } }),
        null
      ).title
    ).toBe('Ticketero’s worker finished')
  })
})
