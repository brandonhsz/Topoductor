// A toast at the window's top right as a bot starts (or finishes) a worker; a click opens the worker.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { INLINE_ACTION_CLASS_NAMES } from '@/components/ui/sonner'
import { useAppStore } from '@/store/index'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { formatBotItemNumber } from '../../../../shared/bots/items/bot-items'
import type { BotWorkerNotice } from '../../../../shared/bots/bot-worker-notice'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export const BOT_WORKER_TOASTER_ID = 'bot-workers'
export const BOT_WORKER_TOAST_DURATION_MS = 6000

export type BotWorkerToastCopy = { title: string; subject: string; place: string | null }

/** The toast's lines: who did what, the item or task, and the project and workspace it runs in. */
export function botWorkerToastCopy(
  notice: BotWorkerNotice,
  place: string | null
): BotWorkerToastCopy {
  const title =
    notice.kind === 'started'
      ? translate('bots.workerToast.started', '{{bot}} started a worker', { bot: notice.botName })
      : notice.worker.state === 'failed'
        ? translate('bots.workerToast.failed', '{{bot}}’s worker failed', { bot: notice.botName })
        : translate('bots.workerToast.finished', '{{bot}}’s worker finished', {
            bot: notice.botName
          })
  const subject = notice.item
    ? `${formatBotItemNumber(notice.item.number)} ${notice.item.title}`
    : notice.worker.title
  return { title, subject, place }
}

/** "Project · workspace" for a worker's workspace, as this window lists it; null when unlisted. */
export function workerPlaceLabel(worktreeId: string | null): string | null {
  if (!worktreeId) {
    return null
  }
  const state = useAppStore.getState()
  const worktree = findWorktreeById(state, worktreeId)
  if (!worktree) {
    return null
  }
  const repo = state.repos.find((candidate) => candidate.id === worktree.repoId)?.displayName
  return [repo, worktree.displayName].filter(Boolean).join(' · ')
}

export function showBotWorkerToast(notice: BotWorkerNotice, target: RuntimeClientTarget): void {
  const copy = botWorkerToastCopy(notice, workerPlaceLabel(notice.worker.worktreeId))
  const open = (): void => void openOrchestrationWorker(notice.worker, target)
  const id = `bot-worker:${notice.kind}:${notice.worker.dispatchId}`
  toast(
    <button
      type="button"
      className="w-full cursor-pointer text-left font-medium"
      onClick={() => {
        open()
        toast.dismiss(id)
      }}
    >
      {copy.title}
    </button>,
    {
      id,
      toasterId: BOT_WORKER_TOASTER_ID,
      classNames: INLINE_ACTION_CLASS_NAMES,
      duration: BOT_WORKER_TOAST_DURATION_MS,
      description: (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{copy.subject}</span>
          {copy.place ? <span className="truncate text-muted-foreground">{copy.place}</span> : null}
        </span>
      ),
      action: {
        label: translate('bots.workerToast.open', 'Open'),
        onClick: open
      }
    }
  )
}
