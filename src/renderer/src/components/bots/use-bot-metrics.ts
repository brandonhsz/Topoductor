// A bot's last week, as its host counts it; read once per bot shown.
import { useEffect, useState } from 'react'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import type { BotMetrics } from '../../../../shared/bots/bot-metrics'

export function useBotMetrics(bot: BotRef, enabled: boolean): BotMetrics | null {
  const { hostId, id: botId } = bot
  const [metrics, setMetrics] = useState<BotMetrics | null>(null)
  useEffect(() => {
    if (!enabled) {
      setMetrics(null)
      return
    }
    let current = true
    callBotRpc<{ metrics: BotMetrics }>({ hostId }, 'bots.metrics.get', { botId })
      .then((result) => current && setMetrics(result.metrics))
      // An older host has no metrics: the strip just doesn't show.
      .catch(() => current && setMetrics(null))
    return () => {
      current = false
    }
  }, [botId, hostId, enabled])
  return metrics
}
