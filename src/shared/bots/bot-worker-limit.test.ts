import { describe, expect, it } from 'vitest'
import { botWorkerLimitRefusal } from './bot-worker-limit'

const computers = [
  { server: null, running: 2 },
  { server: 'mini', running: 0 },
  { server: 'tower', running: 2 }
]

describe('botWorkerLimitRefusal', () => {
  it('lets every start through without a limit', () => {
    expect(botWorkerLimitRefusal(undefined, null, computers)).toBeNull()
  })

  it('lets a start through under the limit on its computer', () => {
    expect(botWorkerLimitRefusal(2, 'mini', computers)).toBeNull()
  })

  it('refuses at the limit and names paired computers with room', () => {
    const refusal = botWorkerLimitRefusal(2, null, computers)
    expect(refusal).toContain('2 of its 2 workers on this computer')
    expect(refusal).toContain('mini (0 of 2)')
    expect(refusal).not.toContain('tower')
    expect(refusal).toContain('No effects were applied.')
  })

  it('names no other computer when none has room', () => {
    expect(botWorkerLimitRefusal(2, 'tower', [{ server: 'tower', running: 2 }])).not.toContain(
      'Paired computers'
    )
  })
})
