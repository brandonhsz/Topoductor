import { useMemo } from 'react'
import { MADRIGUERA_TEMPLATE_ID } from '../../../src/shared/bots/bot-template-catalog/personal-assistant'
import { peerBoundRpcClient } from '../worktree/execution-hosts/peer-bound-rpc-client'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { botPlaceClient, type BotHomePlace } from '../bots/chats/use-open-bot-home'
import type { HomeBotRow, HomeBots } from '../home/bots/home-bot-rows'
import { useMadrigueraBotKey } from './madriguera-preferences'

export type MadrigueraRow = Extract<HomeBotRow, { kind: 'bot' }>

/** Every Madriguera the phone sees, one per computer that runs one. */
export function madrigueraRows(bots: HomeBots): MadrigueraRow[] {
  return bots.rows.filter(
    (row): row is MadrigueraRow =>
      row.kind === 'bot' && row.bot.templateId === MADRIGUERA_TEMPLATE_ID
  )
}

/** The assistant Home shows: the one picked in Ajustes, else a live one, else any. */
export function useMadrigueraAssistant(bots: HomeBots): {
  row: MadrigueraRow | null
  all: readonly MadrigueraRow[]
} {
  const picked = useMadrigueraBotKey()
  return useMemo(() => {
    const all = madrigueraRows(bots)
    const row =
      all.find((entry) => entry.key === picked) ??
      all.find((entry) => !entry.offline) ??
      all[0] ??
      null
    return { row, all }
  }, [bots, picked])
}

/** The route to the computer the assistant runs on, or null while its paired computer is away. */
export function madrigueraClient(
  place: BotHomePlace,
  clientOf: (pairedHostId: string) => RpcClient | null
): RpcClient | null {
  const paired = clientOf(place.pairedHostId)
  if (!paired) {
    return null
  }
  const server = botPlaceClient(paired, place)
  return place.peer ? peerBoundRpcClient(server, place.peer) : server
}
