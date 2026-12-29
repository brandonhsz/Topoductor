// A bot's spend for Settings and the phone, read from this host's usage logs.
import { BotUsageRead } from '../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { readBotChatBase, runtimeBotChatTreeHost } from '../../../bots/chat-tree/bot-chat-tree-host'
import { readBotUsage } from '../../../bots/bot-usage'
import { invokeHostUsageAnalytics } from '../../../usage/host-usage-analytics'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_USAGE_METHODS = [
  defineMethod({
    name: 'bots.usage.get',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotUsageRead,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      const bot = runtime.parts.bots.records.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const { build } = await readBotChatBase(runtimeBotChatTreeHost(runtime), bot)
      const usage = await readBotUsage({
        invoke: invokeHostUsageAnalytics,
        homeWorktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        workerWorktreeIds: build.placement.worktreeIds()
      })
      return { usage }
    }
  })
]
