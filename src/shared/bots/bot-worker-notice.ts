// A bot starting or finishing a worker, as this host tells its windows (a toast in each).
import type { BotNotifications } from '../bot-types'
import type { OrchestrationSessionWorker } from '../orchestration-session-workers'

export const BOT_WORKER_NOTICE_CHANNEL = 'bots:workerNotice'

export type BotWorkerNoticeKind = 'started' | 'finished'

export type BotWorkerNotice = {
  kind: BotWorkerNoticeKind
  botId: string
  botName: string
  /** The item the worker was started for (`worker-start --item`), else null. */
  item: { number: number; title: string } | null
  worker: OrchestrationSessionWorker
}

/** Whether a bot's switches let this notice through. */
export function botWorkerNoticeAllowed(
  notifications: BotNotifications,
  kind: BotWorkerNoticeKind
): boolean {
  return botNotificationOn(notifications, kind === 'started' ? 'workerStarted' : 'workerFinished')
}

/** A switch's state; the worker toasts' absent switches read as their defaults (starts on, finishes off). */
export function botNotificationOn(
  notifications: BotNotifications,
  key: keyof BotNotifications
): boolean {
  if (key === 'workerStarted') {
    return notifications.workerStarted !== false
  }
  return notifications[key] === true
}
