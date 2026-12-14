import { describe, expect, it } from 'vitest'
import type { OrchestrationWorkerServer } from '../../../../../../orchestration/federation/environment-transport'
import { assertBotWorkerRoom, type BotWorkerLimitRuntime } from './worker-start-bot-limit'

function runtime(working: (string | null)[], maxWorkers?: number): BotWorkerLimitRuntime {
  const servers: OrchestrationWorkerServer[] = [
    { environmentId: 'env-mini', name: 'mini', peerFingerprint: 'a' },
    { environmentId: 'env-shared', name: 'team', peerFingerprint: 'b', sharedHost: true as const }
  ]
  return {
    bots: { list: () => [{ id: 'bot-1', folderWorkspaceId: 'fw-1', maxWorkers }] },
    botWork: {
      listActive: async () => working.map((server) => ({ state: 'working' as const, server }))
    },
    listOrchestrationWorkerServers: async () => servers,
    resolveOrchestrationWorkerServer: async (selector) => {
      const found = servers.find((s) => s.environmentId === selector || s.name === selector)
      if (!found) {
        throw new Error('unknown')
      }
      return found
    }
  }
}

const caller = { workspaceId: 'folder:fw-1' }

describe('assertBotWorkerRoom', () => {
  it('refuses a bot at its limit here, pointing at a paired computer, never a shared host', async () => {
    const start = assertBotWorkerRoom(runtime([null], 1), caller, undefined)
    await expect(start).rejects.toThrow(/mini \(0 of 1\)/)
    await expect(assertBotWorkerRoom(runtime([null], 1), caller, undefined)).rejects.not.toThrow(
      /team/
    )
  })

  it('counts the target computer only', async () => {
    await expect(assertBotWorkerRoom(runtime([null], 1), caller, 'mini')).resolves.toBeUndefined()
  })

  it('leaves bots without a limit and non-bot callers alone', async () => {
    await expect(
      assertBotWorkerRoom(runtime([null, null], undefined), caller, undefined)
    ).resolves.toBeUndefined()
    await expect(
      assertBotWorkerRoom(runtime([null], 1), { workspaceId: 'wt-other' }, undefined)
    ).resolves.toBeUndefined()
  })
})
