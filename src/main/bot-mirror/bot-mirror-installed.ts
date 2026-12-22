// The running bot mirror service, set once this runtime is signed in to Topo Cloud.
import type { BotMirrorService } from './bot-mirror-service'

let installed: BotMirrorService | null = null

export function setBotMirrorService(service: BotMirrorService | null): void {
  installed = service
}

export function requireBotMirrorService(): BotMirrorService {
  if (!installed) {
    throw new Error(
      'bot_mirror_unavailable: sign in to Topo on this computer to share bots between computers.'
    )
  }
  return installed
}

export const botMirrorService = (): BotMirrorService | null => installed
