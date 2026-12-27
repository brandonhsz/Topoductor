// The runtime's bot worker notices: a toast in this host's windows and in paired clients, and a
// native banner while no window here has focus.
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { formatBotItemNumber } from '../../shared/bots/items/bot-items'
import {
  BOT_WORKER_NOTICE_CHANNEL,
  type BotWorkerNotice
} from '../../shared/bots/bot-worker-notice'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import type { TopoRuntimeWithBots } from '../runtime/topo-runtime-bots'
import { dispatchItemUid, dispatchStarterBotId } from './items/bot-item-dispatch-facts'
import { botOwnerNoticeText } from './core/bot-owner-notice-copy'
import { BotWorkerNotices } from './bot-worker-notices'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { SessionWorkersRuntime } from '../runtime/rpc/methods/orchestration/worker/session-workers-method'

export function runtimeBotWorkerNotices(base: TopoRuntimeWithBots): BotWorkerNotices {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: that abstract base is only ever instantiated as TopoRuntimeService, its sole concrete subclass.
  const runtime = base as unknown as TopoRuntimeService
  // Notices follow Dispatch changes, so they only read an open database and never open one.
  const openDb = () => runtime['getOrchestrationDbIfAvailable']()
  return new BotWorkerNotices({
    db: openDb,
    bots: () => runtime.bots.list(),
    starterBotId: (dispatchId) => {
      const db = openDb()
      return db ? dispatchStarterBotId(db, dispatchId, runtime.bots.list()) : null
    },
    itemOf: async (dispatchId) => {
      const db = openDb()
      const uid = db ? dispatchItemUid(db, dispatchId) : null
      const item = uid ? await runtime.botItems.openedStore()?.get(uid) : null
      return item ? { number: item.number, title: item.title } : null
    },
    readWorkers: async (dispatchIds) => {
      const { readDispatchWorkers } =
        await import('../runtime/rpc/methods/orchestration/worker/session-workers-method')
      // A notice reads only what is open: it never opens the chat host, which may be closing.
      const reads: SessionWorkersRuntime = {
        getOrchestrationDb: () => runtime.getOrchestrationDb(),
        getOrchestrationFleetAgentStatusSnapshot: (...args) =>
          runtime.getOrchestrationFleetAgentStatusSnapshot(...args),
        ensureStructuredAgentSessionHost: async () => undefined,
        getAgentStatusSnapshotFn: runtime.getAgentStatusSnapshotFn,
        resolveOrchestrationWorkerServer: (selector) =>
          runtime.resolveOrchestrationWorkerServer(selector),
        callOrchestrationWorkerServer: (...args) => runtime.callOrchestrationWorkerServer(...args)
      }
      return getStructuredAgentSessionHost()
        ? readDispatchWorkers(reads, dispatchIds, { lostTerminalsEnded: true })
        : []
    },
    emit: (notice) => {
      const surface = getRuntimeDesktopSurface()
      surface.sendToRenderers?.(BOT_WORKER_NOTICE_CHANNEL, notice)
      // To paired clients' client-event streams too.
      runtime['emitClientEvent']({ type: 'botWorkerNotice', notice })
      if (surface.hasFocusedWindow?.() === false) {
        showNativeBotWorkerNotice(runtime, notice)
      }
    },
    warn: (error) => console.warn('[bots] worker notice failed', error)
  })
}

function showNativeBotWorkerNotice(runtime: TopoRuntimeService, notice: BotWorkerNotice): void {
  const bot = runtime.bots.list().find((candidate) => candidate.id === notice.botId)
  const settings = runtime.requireStore().getSettings().notifications
  if (
    !bot ||
    settings?.enabled === false ||
    runtime.isWorkspaceNotificationMuted(folderWorkspaceKey(bot.folderWorkspaceId))
  ) {
    return
  }
  const { worker, item } = notice
  const title = botOwnerNoticeText(notice.kind === 'started' ? 'workerStarted' : 'workerFinished', {
    bot: notice.botName
  })
  const body = item ? `${formatBotItemNumber(item.number)} ${item.title}` : worker.title
  getRuntimeDesktopSurface().showNotification({
    title,
    body,
    ...(worker.worktreeId ? { target: nativeTarget(worker.worktreeId, worker) } : {})
  })
}

function nativeTarget(
  worktreeId: string,
  worker: BotWorkerNotice['worker']
): { worktreeId: string; paneKey?: string; surface?: 'terminal' | 'agent-session' } {
  if (worker.chatSessionId) {
    return { worktreeId, paneKey: chatPaneKey(worker.chatSessionId), surface: 'agent-session' }
  }
  return worker.paneKey
    ? { worktreeId, paneKey: worker.paneKey, surface: 'terminal' }
    : { worktreeId }
}
