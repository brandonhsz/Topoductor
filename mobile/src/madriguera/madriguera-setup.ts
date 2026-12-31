import { botTemplate } from '../../../src/shared/bots/create/bot-templates'
import { templateProposal } from '../../../src/shared/bots/create/bot-proposal'
import { botTemplateWord } from '../../../src/shared/bots/create/bot-template-text'
import { MADRIGUERA_TEMPLATE_ID } from '../../../src/shared/bots/bot-template-catalog/personal-assistant'
import { automationSetEnabled } from '../bots/automations/bot-automation-operations'
import { botActivityRead, botUpdate } from '../bots/core/bot-sheet-operations'
import type { NewBotSeed } from '../bots/create/MobileNewBotPickers'
import type { PhoneBot } from '../bots/core/host-bots-operations'
import { readHostMethodReply } from '../host-screen/sidebar-feed/host-sidebar-feed-operations'
import type { Translate } from '../i18n/mobile-i18n'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { MADRIGUERA_TEMPLATE_NAME_PREFIX } from './madriguera-words'

/** New bot's form filled in from the Madriguera template, named in the UI language. */
export function madrigueraSeed(t: Translate): NewBotSeed | null {
  const template = botTemplate(MADRIGUERA_TEMPLATE_ID)
  return template
    ? {
        proposal: templateProposal(template, { name: botTemplateWord(template, 'name', t) }),
        origin: t('madriguera.setup.origin', 'Madriguera, your personal assistant')
      }
    : null
}

/** A template's schedules are made turned off; Madriguera's are its point, so they start on. It
 *  also asks before sending email or changing the calendar. A failed step leaves the toggle in Ajustes. */
export async function finishMadrigueraSetup(
  bot: PhoneBot,
  client: RpcClient | null
): Promise<void> {
  if (!client) {
    return
  }
  const write = { failWhenDisconnected: true }
  await botUpdate
    .request(client, { botId: bot.id, updates: { actionRules: { send: 'ask' } } }, write)
    .catch(() => undefined)
  const read = await botActivityRead.request(client, { botId: bot.id }).then(
    (reply) => readHostMethodReply(reply, botActivityRead.interpret),
    () => null
  )
  if (read?.kind !== 'answered') {
    return
  }
  const off = read.value.activity.automations.filter(
    ({ automation }) =>
      !automation.enabled && automation.name.startsWith(MADRIGUERA_TEMPLATE_NAME_PREFIX)
  )
  await Promise.all(
    off.map(({ automation }) =>
      automationSetEnabled
        .request(client, { id: automation.id, updates: { enabled: true } }, write)
        .catch(() => undefined)
    )
  )
}
