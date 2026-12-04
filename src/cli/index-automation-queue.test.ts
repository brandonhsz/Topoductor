import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { callMock, runtimeClientConstructorMock, serveTopoAppMock, getDefaultUserDataPathMock } =
  vi.hoisted(() => ({
    callMock: vi.fn(),
    runtimeClientConstructorMock: vi.fn(),
    serveTopoAppMock: vi.fn(),
    getDefaultUserDataPathMock: vi.fn(() => '/tmp/topo-user-data')
  }))

vi.mock('./runtime-client', async () => {
  const { createRuntimeClientModuleMock } = await import('./index-test-harness.js')
  return createRuntimeClientModuleMock({
    callMock,
    runtimeClientConstructorMock,
    serveTopoAppMock,
    getDefaultUserDataPathMock
  })
})

import { main } from './index'
import { okFixture, queueFixtures } from './test-fixtures'

const ITEM = {
  id: 'item-1',
  label: 'OP-46',
  title: 'Plan paused',
  source: 'resume',
  worktreeId: 'repo::/wt',
  addedAt: 1
}

function printed(logSpy: ReturnType<typeof vi.spyOn>): string {
  return String(logSpy.mock.calls.at(-1)?.[0])
}

describe('topo automations queue', () => {
  let logSpy: ReturnType<typeof vi.spyOn>
  let priorExitCode: typeof process.exitCode

  beforeEach(() => {
    callMock.mockReset()
    runtimeClientConstructorMock.mockReset()
    priorExitCode = process.exitCode
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
    process.exitCode = priorExitCode
  })

  it('lists the queue in order for people', async () => {
    queueFixtures(
      callMock,
      okFixture('req', {
        items: [
          ITEM,
          {
            ...ITEM,
            id: 'item-2',
            label: 'OP-7',
            title: undefined,
            source: 'todo',
            worktreeId: undefined
          }
        ]
      })
    )

    await main(['automations', 'queue', 'list', '--id', 'auto-1'], '/tmp')

    expect(callMock).toHaveBeenCalledWith('automation.queue.list', { id: 'auto-1' })
    expect(printed(logSpy)).toContain('1. OP-46  Plan paused · resume · repo::/wt')
    expect(printed(logSpy)).toContain('2. OP-7  todo')
  })

  it('adds with a 1-based position and the resume workspace', async () => {
    queueFixtures(callMock, okFixture('req', { item: ITEM }))

    await main(
      [
        'automations',
        'queue',
        'add',
        '--id',
        'auto-1',
        '--label',
        'OP-46',
        '--title',
        'Plan paused',
        '--worktree',
        'repo::/wt',
        '--index',
        '1',
        '--json'
      ],
      '/tmp'
    )

    expect(callMock).toHaveBeenCalledWith('automation.queue.add', {
      id: 'auto-1',
      label: 'OP-46',
      title: 'Plan paused',
      note: undefined,
      repo: undefined,
      worktreeId: 'repo::/wt',
      index: 0
    })
    expect(JSON.parse(printed(logSpy))).toMatchObject({
      ok: true,
      result: { item: { id: 'item-1' } }
    })
  })

  it('moves an item to a 1-based position', async () => {
    queueFixtures(callMock, okFixture('req', { items: [ITEM] }))

    await main(
      ['automations', 'queue', 'move', '--id', 'auto-1', '--item', 'item-1', '--index', '2'],
      '/tmp'
    )

    expect(callMock).toHaveBeenCalledWith('automation.queue.move', {
      id: 'auto-1',
      itemId: 'item-1',
      index: 1
    })
  })

  it('removes an item', async () => {
    queueFixtures(callMock, okFixture('req', { removed: true, itemId: 'item-1' }))

    await main(['automations', 'queue', 'remove', '--id', 'auto-1', '--item', 'item-1'], '/tmp')

    expect(callMock).toHaveBeenCalledWith('automation.queue.remove', {
      id: 'auto-1',
      itemId: 'item-1'
    })
    expect(printed(logSpy)).toBe('Removed item-1 from the queue.')
  })

  it('takes the next item as JSON and reports an empty queue for people', async () => {
    queueFixtures(callMock, okFixture('req-1', { item: ITEM }), okFixture('req-2', { item: null }))

    await main(['automations', 'queue', 'next', '--id', 'auto-1', '--json'], '/tmp')
    expect(JSON.parse(printed(logSpy))).toMatchObject({ result: { item: { label: 'OP-46' } } })

    await main(['automations', 'queue', 'next', '--id', 'auto-1'], '/tmp')
    expect(printed(logSpy)).toBe('The queue is empty.')
  })

  it('rejects an unknown source and a move without a position before calling the host', async () => {
    await main(
      ['automations', 'queue', 'add', '--id', 'a', '--label', 'x', '--source', 'later', '--json'],
      '/tmp'
    )
    expect(process.exitCode).toBe(1)
    await main(['automations', 'queue', 'move', '--id', 'a', '--item', 'i', '--json'], '/tmp')
    expect(callMock).not.toHaveBeenCalled()
  })

  it('validates --max-parallel-runs on edit before reading the automation', async () => {
    await main(['automations', 'edit', '--id', 'a', '--max-parallel-runs', '9', '--json'], '/tmp')
    expect(process.exitCode).toBe(1)
    expect(callMock).not.toHaveBeenCalled()
  })
})
