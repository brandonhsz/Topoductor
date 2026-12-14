// A bot's spend as its host's usage logs have it, read once per bot shown.
import { useEffect, useState } from 'react'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import type { BotUsageView } from '../../../../shared/bots/bot-usage'

export function useBotUsage(bot: BotRef, enabled = true): BotUsageView | null {
  const { hostId, id: botId } = bot
  const [usage, setUsage] = useState<BotUsageView | null>(null)
  useEffect(() => {
    setUsage(null)
    if (!enabled) {
      return
    }
    let current = true
    callBotRpc<{ usage: BotUsageView }>({ hostId }, 'bots.usage.get', { botId })
      .then((result) => {
        if (current) {
          setUsage(result.usage)
        }
      })
      .catch((error: unknown) => console.error('Failed to read bot usage:', error))
    return () => {
      current = false
    }
  }, [botId, hostId, enabled])
  return usage
}
