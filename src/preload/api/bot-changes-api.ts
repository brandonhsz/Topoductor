import type { BotChangeScope } from '../../shared/bots/core/bot-change-scope'
import type { BotWorkerNotice } from '../../shared/bots/bot-worker-notice'

/** The host's notice that a bot, its automations or its Activity's work changed, with what it covers. */
export type BotChangesApi = {
  onChanged: (callback: (scope: BotChangeScope | undefined) => void) => () => void
  /** A bot's chat started or finished a worker. Absent where the host never sends it. */
  onWorkerNotice?: (callback: (notice: BotWorkerNotice) => void) => () => void
}
