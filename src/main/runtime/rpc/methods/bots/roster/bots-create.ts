// `bots.create`: the owner's New bot, in Topo (desktop or phone) or `topo bot create`. A bot only
// proposes one (`bots.createOffer`); creating from its card records the new bot against that card.
import type { Bot } from '../../../../../../shared/bot-types'
import { BotCreate, type BotCreateParams } from '../../../../../../shared/rpc-contract/bots-params'
import { botFirstKickoff } from '../../../../../../shared/bots/create/bot-import'
import { botMadeForWorkspacesKickoff } from '../../../../../../shared/bots/workspaces/bot-made-for-workspaces'
import { runtimeBotChats } from '../../../../../bots/chats/bot-chat-session'
import { botOfCaller, botOfToken } from '../../../../../bots/access/bot-of-caller'
import { isAgentRpcCaller } from '../../../callers/rpc-caller-identity'
import { changedBotAnswer } from '../../../../../bots/team-share/bot-share-scoped-view'
import { createBotFromShare } from '../../../../../bots/sharing/bot-share-create'
import {
  botTemplateCreation,
  createBotFromTemplate
} from '../../../../../bots/create/bot-template-create'
import { botShareCreateDeps } from '../sharing/share-create-deps'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../../core'
import { rememberClientWrite } from '../../client-writes/client-write-answers'

const BOT_CANT_CREATE =
  'A bot can’t create a bot. Propose one with `topo bot create --offer`; your owner creates it from the card.'

/** A terminal or a non-bot agent may create a plain or template bot; a bot's chat or run never, and
 *  cards, links and hand-overs stay with the owner's Topo. */
function refuseBotCaller(
  params: { callerSessionId?: string; botToken?: string },
  uiOnly: boolean,
  context: RpcContext
): void {
  if (!isAgentRpcCaller(context.caller)) {
    return
  }
  const { runtime, pairedDeviceId } = context
  if (
    botOfCaller(runtime, params.callerSessionId, pairedDeviceId) ||
    botOfToken(runtime, params.botToken, pairedDeviceId).kind !== 'owner'
  ) {
    throw new InvalidArgumentError(BOT_CANT_CREATE)
  }
  if (uiOnly) {
    throw new InvalidArgumentError('Create this bot from its card or link in Topo.')
  }
}

export const BOT_CREATE_METHOD = defineMethod({
  name: 'bots.create',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'execution-host', teammate: 'refused' },
  params: BotCreate,
  handler: ({ clientWriteId, ...params }, context) =>
    rememberClientWrite('bots.create', clientWriteId, context, () =>
      createOwnerBot(params, context)
    )
})

async function createOwnerBot(
  {
    handOff,
    takingOver,
    fromOffer,
    fromShare,
    fromTemplate,
    callerSessionId,
    botToken,
    ...params
  }: Omit<BotCreateParams, 'clientWriteId'>,
  context: RpcContext
): Promise<{ bot: Bot }> {
  const { runtime } = context
  runtime.parts.bots.records.assertEnabled()
  refuseBotCaller(
    { callerSessionId, botToken },
    Boolean(fromOffer || fromShare || takingOver || params.importFrom),
    context
  )
  let bot: Bot
  if (fromShare) {
    bot = await createBotFromShare(botShareCreateDeps(runtime), { ...params, fromShare })
  } else if (fromOffer) {
    if (!runtime.parts.bots.records.list().some((entry) => entry.id === fromOffer.botId)) {
      throw new InvalidArgumentError('The bot that proposed this bot is gone.')
    }
    // A template offer is still made once per card, its package installed in that same step.
    const template = fromTemplate
      ? botTemplateCreation(botShareCreateDeps(runtime), { ...params, fromTemplate })
      : null
    const made = await runtime.parts.bots.records.createFromOffer(
      { ...(template?.params ?? params), fromOffer },
      template?.origin,
      template?.finish
    )
    if (made.existing) {
      // Already created from this card (another window, or Create and Edit at once): that bot,
      // with no second first turn.
      if (!made.bot) {
        throw new InvalidArgumentError('A bot was already created from that card, then deleted.')
      }
      return changedBotAnswer(context, made.bot)
    }
    bot = made.bot!
  } else if (fromTemplate) {
    bot = await createBotFromTemplate(botShareCreateDeps(runtime), { ...params, fromTemplate })
  } else {
    bot = await runtime.parts.bots.records.create(params)
  }
  if (bot.projectId) {
    runtime.parts.events.notifyMcpServersChanged()
  }
  // Made in Hand to bot: its first turn is the hand-over, once the workspace is under its home.
  if (takingOver) {
    return changedBotAnswer(context, bot)
  }
  // The bot speaks first: its first-run rules turn this into a greeting. Made for workspaces, it then
  // offers to take them over; made from another app's bot, its first turn brings that bot over; made
  // from a link, it says whose; made from a template, it says which.
  const first = runtimeBotChats(runtime).sendToChat(
    bot.id,
    'owner',
    handOff ? botMadeForWorkspacesKickoff(handOff) : botFirstKickoff(bot),
    'bot-created'
  )
  first.catch((error: unknown) => console.warn('[bots] first-run kickoff failed:', error))
  return changedBotAnswer(context, bot)
}
