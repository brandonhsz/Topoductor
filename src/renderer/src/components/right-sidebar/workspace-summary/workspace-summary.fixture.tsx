import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { WorkspaceSummaryData } from './use-workspace-summary'
import type { WorkspaceSummarySessions } from './use-workspace-summary-sessions'
import { buildSummaryChanges } from './workspace-summary-model'
import { WorkspaceSummaryView, type WorkspaceSummaryActions } from './workspace-summary-view'

const MINUTE = 60_000

function session(
  agent: AiVaultSession['agent'],
  title: string,
  minutesAgo: number,
  id = `${agent}-${minutesAgo}`
): AiVaultSession {
  const at = new Date(Date.now() - minutesAgo * MINUTE).toISOString()
  const row: AiVaultSession = {
    id,
    executionHostId: 'local',
    agent,
    sessionId: id,
    title,
    cwd: '/repo/topo',
    branch: 'brandonhsz/wolffish',
    model: null,
    filePath: `/sessions/${id}.jsonl`,
    codexHome: null,
    createdAt: at,
    updatedAt: at,
    modifiedAt: at,
    messageCount: 12,
    totalTokens: 1200,
    previewMessages: [],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null
  }
  return row
}

const entries = (rows: [string, GitStatusEntry['status'], number?, number?][]): GitStatusEntry[] =>
  rows.map(([path, status, added, removed]) => ({
    path,
    status,
    area: status === 'untracked' ? 'untracked' : 'unstaged',
    added,
    removed
  }))

const changes = buildSummaryChanges({
  entries: entries([
    ['src/auth/refresh.ts', 'modified', 24, 8],
    ['src/auth/refresh.test.ts', 'added', 61, 0],
    ['src/auth/session.ts', 'modified', 3, 1]
  ]),
  huge: undefined,
  readError: undefined
})

const sessions: WorkspaceSummarySessions = {
  sessions: [
    session('claude', 'Fix refresh token after sleep', 12),
    session('codex', 'Review the auth retry backoff', 60 * 26)
  ],
  total: 2,
  loading: false,
  error: null
}

const actions: WorkspaceSummaryActions = {
  onShowChecks: () => {},
  onShowSourceControl: () => {},
  onShowHistory: () => {},
  onOpenFile: () => {},
  onOpenSession: () => {},
  getSessionLiveState: (row) => (row.agent === 'claude' ? 'working' : null)
}

const gitData: Pick<WorkspaceSummaryData, 'kind' | 'review' | 'branch' | 'changes'> = {
  kind: 'git',
  review: {
    kind: 'review',
    review: {
      label: 'PR',
      number: 152,
      title: 'UI: redesigned shell',
      state: 'draft',
      checks: { kind: 'counts', passed: 3, pending: 1, failed: 0 },
      commentCount: 2
    }
  },
  branch: {
    name: 'brandonhsz/wolffish',
    detached: false,
    upstream: { ahead: 2, behind: 0 },
    base: 'origin/main'
  },
  changes
}

function Frame({
  data,
  rows = sessions
}: {
  data: Pick<WorkspaceSummaryData, 'kind' | 'review' | 'branch' | 'changes'>
  rows?: WorkspaceSummarySessions
}) {
  return (
    <div className="flex h-[620px] flex-col border border-sidebar-border bg-sidebar">
      <WorkspaceSummaryView data={data} sessions={rows} actions={actions} />
    </div>
  )
}

export const pullRequestWithChecks = defineFixture({
  width: 320,
  render: () => <Frame data={gitData} />
})

export const failingChecks = defineFixture({
  width: 320,
  render: () => (
    <Frame
      data={{
        ...gitData,
        review: {
          kind: 'review',
          review: {
            label: 'PR',
            number: 4821,
            title: 'Retry token refresh with exponential backoff when the device wakes',
            state: 'open',
            checks: { kind: 'counts', passed: 14, pending: 0, failed: 2 },
            commentCount: 7
          }
        },
        branch: { ...gitData.branch!, upstream: { ahead: 0, behind: 3 } }
      }}
    />
  )
})

export const noPullRequest = defineFixture({
  width: 320,
  render: () => (
    <Frame
      data={{
        ...gitData,
        review: { kind: 'none' },
        branch: { ...gitData.branch!, upstream: 'unpublished' },
        changes: { kind: 'clean' }
      }}
      rows={{ sessions: [], total: 0, loading: false, error: null }}
    />
  )
})

export const folderWithoutGit = defineFixture({
  width: 320,
  render: () => (
    <Frame
      data={{ kind: 'plain-folder', review: { kind: 'none' }, branch: null, changes: changes }}
    />
  )
})

export const folderWorkspace = defineFixture({
  width: 320,
  render: () => (
    <Frame
      data={{ kind: 'folder-workspace', review: { kind: 'none' }, branch: null, changes: changes }}
      rows={{ sessions: [], total: 0, loading: true, error: null }}
    />
  )
})

export const manyFiles = defineFixture({
  width: 320,
  render: () => (
    <Frame
      data={{
        ...gitData,
        review: { kind: 'loading' },
        changes: buildSummaryChanges({
          entries: [
            {
              path: 'src/main/ipc/conflicted-handler.ts',
              status: 'modified',
              area: 'unstaged',
              conflictKind: 'both_modified',
              conflictStatus: 'unresolved'
            },
            ...entries(
              Array.from({ length: 23 }, (_, index) => [
                `src/renderer/src/components/right-sidebar/workspace-summary/file-${index + 1}.tsx`,
                index % 5 === 0 ? 'added' : index % 7 === 0 ? 'deleted' : 'modified',
                index * 3 + 1,
                index % 2
              ])
            )
          ],
          huge: undefined,
          readError: undefined
        })
      }}
      rows={{
        sessions: [
          session('claude', 'Esta sesión', 2),
          session('codex', 'Revisión previa', 60 * 20),
          session('gemini', 'Split source-control listing', 60 * 30),
          session('opencode', 'Lint fixes', 60 * 50),
          session('claude', 'First pass on fixtures', 60 * 72)
        ],
        total: 9,
        loading: false,
        error: null
      }}
    />
  )
})
