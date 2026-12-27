// Try an automation: its host starts a read-only test run in a new chat, which opens as a tab.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { openBotChatTab } from './chats/bot-session-open'
import { botErrorMessage } from './core/bot-presentation'

export async function startBotAutomationPreview(bot: Bot, automationId: string): Promise<void> {
  try {
    const { sessionId } = await callBotRpc<{ sessionId: string }>(
      { hostId: bot.hostId },
      'bots.automations.preview',
      { botId: bot.id, automationId }
    )
    toast.message(
      translate(
        'bots.automations.previewStarted',
        'Test run started. It can only read, and it reports what it would do.'
      )
    )
    await openBotChatTab(bot, sessionId)
  } catch (error) {
    toast.error(botErrorMessage(error))
  }
}
