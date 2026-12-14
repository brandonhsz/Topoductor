import { useEffect } from 'react'
import { toast } from 'sonner'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { AppState } from '@/store/types'
import type { BotWorkerNotice } from '../../../../shared/bots/bot-worker-notice'
import { BotWorkerToaster } from './BotWorkerToaster'
import { showBotWorkerToast } from './bot-worker-toasts'

const WORKTREE_ID = 'repo-panel::/work/op-142'

const worker: BotWorkerNotice['worker'] = {
  dispatchId: 'fixture-dispatch-1',
  taskId: 'task-1',
  runId: 'run-1',
  title: 'Fix the login redirect',
  agent: 'claude',
  state: 'working',
  liveness: 'live',
  host: 'local',
  worktreeId: WORKTREE_ID,
  paneKey: null,
  chatSessionId: null,
  startedAt: 1,
  settledAt: null
}

function Stack(): React.JSX.Element {
  useEffect(() => {
    showBotWorkerToast(
      {
        kind: 'started',
        botId: 'ticketero',
        botName: 'Ticketero',
        item: { number: 12, title: 'OP-142 Login redirects to a blank page' },
        worker
      },
      { kind: 'local' }
    )
    showBotWorkerToast(
      {
        kind: 'finished',
        botId: 'reviewer',
        botName: 'Reviewer',
        item: null,
        worker: {
          ...worker,
          dispatchId: 'fixture-dispatch-2',
          title: 'Review PR #88',
          state: 'completed',
          worktreeId: null
        }
      },
      { kind: 'local' }
    )
    return () => {
      toast.dismiss()
    }
  }, [])
  return (
    // A transform makes the frame, not the viewport, the toaster's fixed-position box.
    <div className="relative h-[280px] [transform:translateZ(0)]">
      <BotWorkerToaster />
    </div>
  )
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the toast's place label reads.
const store = {
  repos: [{ id: 'repo-panel', displayName: 'avena.io-panel' }],
  worktreesByRepo: {
    'repo-panel': [{ id: WORKTREE_ID, repoId: 'repo-panel', displayName: 'op-142-login' }]
  }
} as unknown as Partial<AppState>

/** Two bots' worker toasts stacked at the top right: one started for an item, one finished. */
export const stacked = defineFixture({
  width: 900,
  store,
  render: () => <Stack />,
  // Past the toasts' enter animation.
  interact: () => new Promise((resolve) => setTimeout(resolve, 800))
})
