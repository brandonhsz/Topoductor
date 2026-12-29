// A bot's saved versions of its soul, own tools and automations, and putting one back.
import { BotChat, BotMemoryUndo } from '../../../../shared/rpc-contract/bots-params'
import type { BotVersionView } from '../../../../shared/bots/bot-versions'
import { writeBotToolServers } from '../../../bots/tools/bot-tools-file'
import { namedOrCallerBot } from './bots/access/caller-bot'
import { readBotChats } from './bots/chats/chat-list'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_VERSION_METHODS = [
  defineMethod({
    name: 'bots.versions.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotChat,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      const { bot } = namedOrCallerBot(params, context)
      const versions = await runtime.parts.bots.botVersions.list(bot)
      const titles = new Map(
        (await readBotChats(runtime, bot, null, true)).map((chat) => [chat.id, chat.title])
      )
      const rows: BotVersionView[] = versions.map((version) => ({
        ...version,
        chat: version.by.kind === 'chat' ? (titles.get(version.by.sessionId) ?? null) : null
      }))
      return { rows }
    }
  }),
  defineMethod({
    name: 'bots.versions.restore',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotMemoryUndo,
    handler: async (params, context) => {
      context.runtime.parts.bots.records.assertEnabled()
      const { bot } = namedOrCallerBot(params, context)
      try {
        return await context.runtime.parts.bots.botVersions.restore(
          bot,
          params.id,
          writeBotToolServers
        )
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  })
]
