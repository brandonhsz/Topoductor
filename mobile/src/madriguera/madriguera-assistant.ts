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

/** The route to the computer the assistant runs on, kept while that route is the same, so its
 *  reads don't restart on every render; null while its paired computer is away. */
export function useMadrigueraClient(
  place: BotHomePlace | null,
  clientOf: (pairedHostId: string) => RpcClient | null
): RpcClient | null {
  const paired = place ? clientOf(place.pairedHostId) : null
  const executionHost = place?.executionHost
  const peer = place?.peer
  return useMemo(() => {
    if (!paired || !executionHost) {
      return null
    }
    const server = botPlaceClient(paired, { pairedHostId: '', executionHost })
    return peer ? peerBoundRpcClient(server, peer) : server
  }, [paired, executionHost, peer])
}
