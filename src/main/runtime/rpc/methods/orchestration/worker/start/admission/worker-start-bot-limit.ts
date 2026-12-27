// A bot's limit on workers running at once on each computer, checked before a start has any effect.
import type { Bot } from '../../../../../../../../shared/bot-types'
import {
  type BotWorkerComputer,
  botWorkerLimitRefusal
} from '../../../../../../../../shared/bots/bot-worker-limit'
import { botOfHome } from '../../../../../../../bots/workspaces/bot-home-membership'
import type { BotWorkerSummary } from '../../../../../../../../shared/bots/work/bot-work-list'
import type { OrchestrationEntryCaller } from '../../../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'
import type { OrchestrationWorkerServer } from '../../../../../../orchestration/federation/environment-transport'

export type BotWorkerLimitRuntime = {
  bots: { list: () => readonly Pick<Bot, 'id' | 'folderWorkspaceId' | 'maxWorkers'>[] }
  botWork: {
    listActive: (botId: string) => Promise<readonly Pick<BotWorkerSummary, 'state' | 'server'>[]>
  }
  listOrchestrationWorkerServers: () => Promise<readonly { environmentId: string; name: string }[]>
  resolveOrchestrationWorkerServer: (selector: string) => Promise<OrchestrationWorkerServer>
}

/** Refuses a new worker of a bot at its limit on the computer it would run on. Counts what the bot's
 *  work record lists as working, so two starts in the same instant can both pass. */
export async function assertBotWorkerRoom(
  runtime: BotWorkerLimitRuntime,
  caller: Pick<OrchestrationEntryCaller, 'kind'> & { workspaceId?: string },
  on: string | undefined
): Promise<void> {
  if (caller.kind === 'peer' || caller.workspaceId === undefined) {
    return
  }
  const bot = botOfHome(runtime.bots, { workspaceId: caller.workspaceId })
  if (bot?.maxWorkers === undefined) {
    return
  }
  const target = on ? (await runtime.resolveOrchestrationWorkerServer(on)).name : null
  const running = (await runtime.botWork.listActive(bot.id)).filter(
    (worker) => worker.state === 'working'
  )
  const count = (server: string | null) =>
    running.filter((worker) => worker.server === server).length
  // Shared agent hosts run other people's work; only this bot's own computers take its workers.
  const servers = await Promise.all(
    (await runtime.listOrchestrationWorkerServers()).map((server) =>
      runtime.resolveOrchestrationWorkerServer(server.environmentId).catch(() => null)
    )
  )
  const computers: BotWorkerComputer[] = [
    { server: null, running: count(null) },
    ...servers.flatMap((server) =>
      server && !server.sharedHost ? [{ server: server.name, running: count(server.name) }] : []
    )
  ]
  const refusal = botWorkerLimitRefusal(bot.maxWorkers, target, computers)
  if (refusal) {
    throw new OrchestrationError('bot_worker_limit', refusal, { effectsApplied: false })
  }
}
