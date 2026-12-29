// What happens on a host when the turn moves: the one taking over picks up from the copied step,
// the one that lost it keeps its unsynced work aside, and the owner hears about both.
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_MIRROR_CHAT_FILE } from '../../shared/bot-mirror/bot-mirror-contract'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { runtimeBotChats } from '../bots/chats/bot-chat-session'
import { releaseHeldBotMail } from '../bots/chats/bot-paused-mail'
import type { BotMirrorRecord } from './bot-mirror-records'
import { readCopiedState, takeoverMessage } from './bot-mirror-takeover'
import { keepUnsyncedWork } from './bot-mirror-unsynced-work'

export type BotTurnNoticeContext = {
  runtime: TopoRuntimeService
  /** This host's name. */
  here: string
  labelOf: (machineId: string) => string
  stateFolder: (mirrorId: string) => string
}

function notify(runtime: TopoRuntimeService, bot: Bot, id: string, title: string, body: string) {
  runtime.parts.events.mobileNotifications.dispatchOwnerNotice(
    {
      id: `bot-mirror:${bot.id}:${id}`,
      title,
      body,
      worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
      botId: bot.id
    },
    runtime.parts.host.requireStore().getSettings().notifications
  )
}

const botOf = (runtime: TopoRuntimeService, record: BotMirrorRecord) =>
  runtime.parts.bots.records.list().find((entry) => entry.id === record.botId)

export async function startTakeover(
  ctx: BotTurnNoticeContext,
  record: BotMirrorRecord,
  from: string,
  asked: boolean
): Promise<void> {
  const { runtime, here } = ctx
  const bot = botOf(runtime, record)
  if (!bot) {
    return
  }
  releaseHeldBotMail(runtime, bot)
  const stateFolder = ctx.stateFolder(record.mirrorId)
  const state = await readCopiedState(stateFolder)
  const chatPath =
    record.revision > 0 ? join(stateFolder, ...BOT_MIRROR_CHAT_FILE.split('/').slice(1)) : null
  const chats = runtimeBotChats(runtime)
  await chats.reset(bot.id, 'owner')
  await chats.sendToChat(
    bot.id,
    'owner',
    takeoverMessage({ from: ctx.labelOf(from), here, asked, state, chatPath }),
    'bot-created'
  )
  notify(
    runtime,
    bot,
    `took-over:${record.turn}`,
    `${here} retomó el trabajo de ${bot.name}`,
    asked
      ? `Sigue en ${here}, como pediste.`
      : `${ctx.labelOf(from)} dejó de responder; ${bot.name} sigue desde el último paso en ${here}.`
  )
}

export async function yieldTurn(
  ctx: BotTurnNoticeContext,
  record: BotMirrorRecord,
  by: string
): Promise<void> {
  const { runtime } = ctx
  const bot = botOf(runtime, record)
  if (!bot) {
    return
  }
  const kept = await keepUnsyncedWork(runtime, bot, record, ctx.here).catch((error: unknown) => {
    console.warn('[bot-mirror] keeping the unsynced work failed', error)
    return []
  })
  const taker = ctx.labelOf(by)
  notify(
    runtime,
    bot,
    `taken:${record.turn}`,
    `${bot.name} sigue en ${taker}`,
    kept.length > 0
      ? `Mientras no había conexión, ${taker} tomó el turno. El trabajo sin copiar quedó en ${kept.join(', ')}.`
      : `${taker} tomó el turno mientras este equipo no respondía. Aquí queda como respaldo.`
  )
}
