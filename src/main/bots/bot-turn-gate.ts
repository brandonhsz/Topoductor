// A bot that lives on several hosts works only on the one with its turn. Everywhere else it reads as
// paused, which every automation, mail and connector path already respects.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Bot } from '../../shared/bot-types'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getProfileUserDataPath } from '../topo-profiles/profile-storage-paths'

export type BotTurnHold = 'checking' | 'elsewhere' | 'offline' | 'handing-over'

const holds = new Map<string, BotTurnHold>()
let version = 0
let loaded = false

const SavedSchema = lazyZodSchema(() =>
  z.object({ bots: z.array(z.object({ botId: z.string() })) })
)

/** Before anything asks the cloud, every shared bot starts held: another host may have its turn. */
function loadSavedHolds(): void {
  loaded = true
  try {
    const saved = SavedSchema.parse(
      JSON.parse(readFileSync(join(getProfileUserDataPath(), 'bot-mirrors.json'), 'utf8'))
    )
    for (const { botId } of saved.bots) {
      if (!holds.has(botId)) {
        holds.set(botId, 'checking')
      }
    }
    version++
  } catch {
    // None saved: no bot here lives on several hosts.
  }
}
let last: { bots: readonly Bot[]; version: number; gated: Bot[] } | null = null

export function setBotTurnHold(botId: string, hold: BotTurnHold | null): void {
  if (!loaded) {
    loadSavedHolds()
  }
  if ((holds.get(botId) ?? null) === hold) {
    return
  }
  if (hold) {
    holds.set(botId, hold)
  } else {
    holds.delete(botId)
  }
  version++
}

export const botTurnHold = (botId: string): BotTurnHold | null => holds.get(botId) ?? null

/** The same array while nothing is held, so a host without mirrored bots pays nothing. */
export function botsWithTurnHolds(bots: Bot[]): Bot[] {
  if (!loaded && bots.length > 0) {
    loadSavedHolds()
  }
  if (holds.size === 0) {
    return bots
  }
  if (last?.bots !== bots || last.version !== version) {
    last = {
      bots,
      version,
      gated: bots.map((bot) => (holds.has(bot.id) && !bot.paused ? { ...bot, paused: true } : bot))
    }
  }
  return last.gated
}
