import { useCallback, useEffect, useState } from 'react'
import type { BotItem } from '../../../src/shared/bots/items/bot-items'
import { botActivityRead, type SheetActivity } from '../bots/core/bot-sheet-operations'
import { readBotItems } from '../bots/items/bot-item-operations'
import { readHostMethodReply } from '../host-screen/sidebar-feed/host-sidebar-feed-operations'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

const REFRESH_MS = 60_000

export type MadrigueraReads = {
  /** The last good reads; kept while the computer is away, so Hoy shows what it last knew. */
  activity: SheetActivity | null
  items: readonly BotItem[] | null
  /** The newest read failed or the computer is away. */
  stale: boolean
  refresh: () => void
}

/** The assistant's activity and items, read on show and each minute while shown. */
export function useMadrigueraReads(
  client: RpcClient | null,
  botId: string | null,
  active: boolean
): MadrigueraReads {
  const [activity, setActivity] = useState<SheetActivity | null>(null)
  const [items, setItems] = useState<readonly BotItem[] | null>(null)
  const [stale, setStale] = useState(false)
  const [tick, setTick] = useState(0)
  const [shownBot, setShownBot] = useState(botId)
  if (shownBot !== botId) {
    // Another computer's assistant: nothing of the last one carries over.
    setShownBot(botId)
    setActivity(null)
    setItems(null)
  }

  useEffect(() => {
    if (!active || !client || !botId) {
      setStale(client === null)
      return undefined
    }
    let current = true
    const read = async () => {
      const [activityReply, itemsReply] = await Promise.all([
        botActivityRead.request(client, { botId }).then(
          (reply) => readHostMethodReply(reply, botActivityRead.interpret),
          () => ({ kind: 'failed' as const })
        ),
        readBotItems(client, botId)
      ])
      if (!current) {
        return
      }
      if (activityReply.kind === 'answered') {
        setActivity(activityReply.value.activity)
      }
      if (itemsReply.kind === 'read') {
        setItems(itemsReply.value.items)
      }
      setStale(activityReply.kind !== 'answered' || itemsReply.kind !== 'read')
    }
    void read()
    const timer = setInterval(() => void read(), REFRESH_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [active, client, botId, tick])

  const refresh = useCallback(() => setTick((count) => count + 1), [])
  return { activity, items, stale, refresh }
}
