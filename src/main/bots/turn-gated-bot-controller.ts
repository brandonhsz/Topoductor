import type { Bot } from '../../shared/bot-types'
import { BotController } from './core/bot-controller'
import { botsWithTurnHolds } from './bot-turn-gate'

/** The runtime's bots: one that lives on several hosts reads as paused while another has its turn. */
export class TurnGatedBotController extends BotController {
  override list(): Bot[] {
    return botsWithTurnHolds(super.list())
  }
}
