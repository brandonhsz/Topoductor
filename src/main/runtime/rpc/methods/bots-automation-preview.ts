// Try an automation: its prompt in a new chat of the bot's, held read-only, reporting what it would do.
import { randomUUID } from 'node:crypto'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/access/bot-acts-for'
import { BotAutomationPreviewStart } from '../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { automationRunPrompt } from '../../../automations/automation-event-prompt'
import { runtimeBotAutomationSessions } from '../../../bots/runs/bot-automation-sessions'
import {
  automationPreviewPrompt,
  withAutomationPreview
} from '../../../bots/bot-automation-previews'
import { defineMethod, InvalidArgumentError } from '../core'

export const BOT_AUTOMATION_PREVIEW_METHODS = [
  defineMethod({
    name: 'bots.automations.preview',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotAutomationPreviewStart,
    handler: async (params, { runtime }) => {
      runtime.parts.bots.records.assertEnabled()
      const bot = runtime.parts.bots.records.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const home = folderWorkspaceKey(bot.folderWorkspaceId)
      const automation = runtime.parts.commands.automations
        .listForScope()
        .automations.find((entry) => entry.id === params.automationId && entry.workspaceId === home)
      if (!automation) {
        throw new InvalidArgumentError('automation_not_found')
      }
      const sessionId = randomUUID()
      // Recorded before the session exists, so its launch already knows it only reads.
      runtime.parts.bots.lookAround.update(bot.id, (state) => ({
        state: withAutomationPreview(state, {
          sessionId,
          automationId: automation.id,
          at: Date.now()
        }),
        result: undefined
      }))
      await runtimeBotAutomationSessions(runtime).startConversation(bot, {
        text: automationPreviewPrompt(
          automation.name,
          automationRunPrompt(automation.prompt, undefined)
        ),
        title: `Preview: ${automation.name}`,
        sessionId,
        actsFor: { actsFor: [...OWNER_ACTS_FOR] }
      })
      return { sessionId }
    }
  })
]
