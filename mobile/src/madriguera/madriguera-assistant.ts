import { useMemo } from 'react'
import { MADRIGUERA_TEMPLATE_ID } from '#shared/bots/bot-template-catalog/personal-assistant'
import { peerBoundRpcClient } from '../worktree/execution-hosts/peer-bound-rpc-client'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { botPlaceClient, type BotHomePlace } from '../bots/chats/use-open-bot-home'
import type { HomeBotRow, HomeBots } from '../home/bots/home-bot-rows'
import { useMadrigueraBotKey } from './madriguera-preferences'

export type MadrigueraRow = Extract<HomeBotRow, { kind: 'bot' }>

/** Every Madriguera the phone sees: made from its template, set up or picked here, or so named
 *  (a host that doesn't keep template ids, or one set up by hand in a chat). */
function madrigueraRows(bots: HomeBots, picked: string): MadrigueraRow[] {
  return bots.rows.filter(
    (row): row is MadrigueraRow =>
      row.kind === 'bot' &&
      (row.bot.templateId === MADRIGUERA_TEMPLATE_ID ||
        (picked !== '' && row.bot.id === picked) ||
        row.bot.name.trim().toLocaleLowerCase() === MADRIGUERA_TEMPLATE_ID)
  )
}

/** The assistant Home shows: the one picked in Ajustes, else a live one, else any. */
export function useMadrigueraAssistant(bots: HomeBots): {
  row: MadrigueraRow | null
  all: readonly MadrigueraRow[]
  /** Their bot ids, which the coding tool's Home leaves out. */
  botIds: ReadonlySet<string>
} {
  const picked = useMadrigueraBotKey()
  return useMemo(() => {
    const all = madrigueraRows(bots, picked)
    const row =
      all.find((entry) => entry.bot.id === picked) ??
      all.find((entry) => !entry.offline) ??
      all[0] ??
      null
    return { row, all, botIds: new Set(all.map((entry) => entry.bot.id)) }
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
