// A bot's last week, for the strip at the top of its Home.
import { botMetrics } from '../../../../shared/bots/bot-metrics'
import { BotUsageRead } from '../../../../shared/rpc-contract/bots-params'
import { readBotChats } from './bots/chats/chat-list'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_METRICS_METHODS = [
  defineMethod({
    name: 'bots.metrics.get',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotUsageRead,
    handler: async (params, { runtime }) => {
      runtime.parts.bots.records.assertEnabled()
      const bot = runtime.parts.bots.records.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const ids = runtime.parts.commands.automations
        .listForScope()
        .automations.filter((automation) => automation.bot?.botId === bot.id)
        .map((automation) => automation.id)
      const runs = [...runtime.parts.commands.automations.listRunsByAutomation(ids).values()].flat()
      const chats = await readBotChats(runtime, bot, null, true)
      return { metrics: botMetrics(runs, chats, Date.now()) }
    }
  })
]
