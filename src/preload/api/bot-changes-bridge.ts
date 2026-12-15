import { subscribeToIpc } from './subscribe-to-ipc'
import type { PreloadApi } from '../api-types'
import { readBotChangeScopeWithItems } from '../../shared/bots/bot-change-scope'
import {
  BOT_WORKER_NOTICE_CHANNEL,
  type BotWorkerNotice
} from '../../shared/bots/bot-worker-notice'

export const botChangesApi = {
  onChanged: (callback) => {
    const listener = (_event: unknown, scope?: unknown): void =>
      callback(readBotChangeScopeWithItems(scope))
<<<<<<< HEAD
    ipcRenderer.on('bots:changed', listener)
    return () => ipcRenderer.removeListener('bots:changed', listener)
  },
  onWorkerNotice: (callback) => {
    const listener = (_event: unknown, notice: BotWorkerNotice): void => callback(notice)
    ipcRenderer.on(BOT_WORKER_NOTICE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(BOT_WORKER_NOTICE_CHANNEL, listener)
=======
    return subscribeToIpc('bots:changed', listener)
>>>>>>> upstream/main
  }
} satisfies PreloadApi['botChanges']
