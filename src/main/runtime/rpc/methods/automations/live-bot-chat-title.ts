import type { Automation, AutomationBotTarget } from '#shared/automations/automation-definition'
import { botGroupRoomSeatOfTarget } from '#shared/bots/groups/bot-group'
import { botGroupRoomChat } from '../../../../bots/groups/bot-group-automation-run'
import { runtimeBotGroups } from '../../../../bots/groups/bot-group-runtime'
import {
  lineageLiveSession,
  readAgentSessionRecordStore
} from '../../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { TopoRuntimeService } from '../../../topo-runtime'

/** The automation with its bot chat titled as the chat, or its group room, is named now; the saved
 *  title stands while that can't be read or has no name. */
export function withLiveBotChatTitle<A extends Pick<Automation, 'bot'>>(
  automation: A,
  runtime: TopoRuntimeService
): A {
  const { bot } = automation
  const title = bot && liveChatTitle(bot, runtime)
  return title && bot.chat && title !== bot.chat.title
    ? { ...automation, bot: { ...bot, chat: { ...bot.chat, title } } }
    : automation
}

function liveChatTitle(bot: AutomationBotTarget, runtime: TopoRuntimeService): string | undefined {
  const seat = botGroupRoomSeatOfTarget(bot)
  if (seat) {
    try {
      return botGroupRoomChat(runtimeBotGroups(runtime), { id: bot.botId }, seat)?.title
    } catch {
      // An unreadable room must not fail the list.
      return undefined
    }
  }
  const store = bot.chat ? readAgentSessionRecordStore() : null
  return store && bot.chat
    ? lineageLiveSession(store, bot.chat.sessionId)?.conversationName
    : undefined
}
