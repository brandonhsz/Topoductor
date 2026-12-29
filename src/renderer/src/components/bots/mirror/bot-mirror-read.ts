// Which computers a bot lives on and which one has its turn, read from the bot's own host.
import {
  BOT_MIRROR_METHODS,
  type BotMirrorView
} from '../../../../../shared/bot-mirror/bot-mirror-contract'
import { botTarget, type BotRef } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createBotHostPerBotRead } from '@/lib/bot-host-per-bot-read'
import type { RpcMethodName } from '../../../../../shared/rpc-contract/rpc-params-catalog.generated'

export type BotMirrorRead = { view: BotMirrorView | null; machineId: string | null }

const botMirrorRead = createBotHostPerBotRead<BotMirrorRead, typeof BOT_MIRROR_METHODS.status>({
  method: BOT_MIRROR_METHODS.status,
  kinds: ['bot'],
  pick: (status) => {
    const byBot: Record<string, BotMirrorRead> = {}
    for (const view of status.bots) {
      byBot[view.botId] = { view, machineId: status.machineId }
    }
    return byBot
  },
  same: (a, b) => JSON.stringify(a) === JSON.stringify(b)
})

/** Undefined while the bot lives on one host, or its host predates multihost bots. */
export function useBotMirror(bot: BotRef | null): BotMirrorRead | undefined {
  return botMirrorRead.useValue(bot)
}

/** After the owner changes where the bot lives, so the controls show it now. */
export async function callBotMirror(
  bot: BotRef,
  method: RpcMethodName,
  params: unknown
): Promise<void> {
  await callRuntimeRpc<unknown>(botTarget(bot), method, params)
  await botMirrorRead.read(bot.hostId)
}

export function holderOf(view: BotMirrorView): BotMirrorView['hosts'][number] | null {
  return view.hosts.find((host) => host.holder) ?? null
}
