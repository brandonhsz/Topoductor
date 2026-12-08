import { describe, expect, it, vi } from 'vitest'
import type { ClaudeArtifactChangesPage } from '../../../../shared/artifacts/claude-artifacts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  createClaudeArtifactChangesPoller,
  publishClaudeArtifactChanges,
  subscribeClaudeArtifactChanges,
  watchClaudeArtifactChangesTarget,
  watchedClaudeArtifactTargets
} from './claude-artifact-changes'

const LOCAL: RuntimeClientTarget = { kind: 'local' }
const REMOTE: RuntimeClientTarget = { kind: 'environment', environmentId: 'env-1' }

function page(seq: number, ...recordIds: string[]): ClaudeArtifactChangesPage {
  return {
    seq,
    changes: recordIds.map((recordId, index) => ({
      seq: seq - recordIds.length + index + 1,
      recordId,
      kind: 'version-added' as const
    }))
  }
}

describe('claude artifact changes poller', () => {
  it('takes its first answer as the baseline, then applies only newer changes', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(page(4, 'old'))
      .mockResolvedValueOnce(page(6, 'a', 'b'))
    const apply = vi.fn()
    const poller = createClaudeArtifactChangesPoller({ call, apply })
    await poller.poll([LOCAL])
    expect(apply).not.toHaveBeenCalled()
    await poller.poll([LOCAL])
    expect(call.mock.calls.map(([target, afterSeq]) => [target, afterSeq])).toEqual([
      [LOCAL, 0],
      [LOCAL, 4]
    ])
    expect(apply).toHaveBeenCalledWith(page(6, 'a', 'b'), LOCAL)
  })

  it('keeps a separate position per host', async () => {
    const call = vi.fn(async (target: RuntimeClientTarget, afterSeq: number) =>
      target.kind === 'local' ? page(afterSeq + 1, 'l') : page(afterSeq + 10, 'r')
    )
    const poller = createClaudeArtifactChangesPoller({ call, apply: vi.fn() })
    await poller.poll([LOCAL, REMOTE])
    await poller.poll([LOCAL, REMOTE])
    expect(call.mock.calls.slice(2).map(([, afterSeq]) => afterSeq)).toEqual([1, 10])
  })

  it('reads the whole log again after a host restarts it', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(page(40))
      .mockResolvedValueOnce(page(2))
      .mockResolvedValueOnce(page(2, 'x', 'y'))
    const apply = vi.fn()
    const poller = createClaudeArtifactChangesPoller({ call, apply })
    await poller.poll([LOCAL])
    await poller.poll([LOCAL])
    expect(apply).not.toHaveBeenCalled()
    await poller.poll([LOCAL])
    expect(call.mock.calls.at(-1)?.[1]).toBe(0)
    expect(apply).toHaveBeenCalledWith(page(2, 'x', 'y'), LOCAL)
  })

  it('backs off a host that fails and asks it again later', async () => {
    let now = 0
    const call = vi.fn().mockRejectedValueOnce(new Error('method not found'))
    call.mockResolvedValue(page(1))
    const poller = createClaudeArtifactChangesPoller({ call, apply: vi.fn(), now: () => now })
    await poller.poll([LOCAL])
    await poller.poll([LOCAL])
    expect(call).toHaveBeenCalledTimes(1)
    now = 3_000
    await poller.poll([LOCAL])
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('does not start a round while the last one is still out', async () => {
    let release: (value: ClaudeArtifactChangesPage) => void = () => {}
    const call = vi.fn(
      () => new Promise<ClaudeArtifactChangesPage>((resolve) => (release = resolve))
    )
    const poller = createClaudeArtifactChangesPoller({ call, apply: vi.fn() })
    const first = poller.poll([LOCAL])
    await poller.poll([LOCAL])
    expect(call).toHaveBeenCalledTimes(1)
    release(page(1))
    await first
  })
})

describe('claude artifact changes registry', () => {
  it('lists each watched host once while anyone watches it', () => {
    const stopA = watchClaudeArtifactChangesTarget(REMOTE)
    const stopB = watchClaudeArtifactChangesTarget({ kind: 'environment', environmentId: 'env-1' })
    expect(watchedClaudeArtifactTargets()).toEqual([REMOTE])
    stopA()
    expect(watchedClaudeArtifactTargets()).toEqual([REMOTE])
    stopB()
    expect(watchedClaudeArtifactTargets()).toEqual([])
  })

  it('tells subscribers about pages with changes', () => {
    const listener = vi.fn()
    const stop = subscribeClaudeArtifactChanges(listener)
    publishClaudeArtifactChanges(page(3, 'a'), LOCAL)
    publishClaudeArtifactChanges(page(3), LOCAL)
    stop()
    publishClaudeArtifactChanges(page(4, 'b'), LOCAL)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(page(3, 'a'), LOCAL)
  })
})
