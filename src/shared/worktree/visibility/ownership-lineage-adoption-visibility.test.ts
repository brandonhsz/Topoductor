import { describe, expect, it } from 'vitest'
import type { GlobalSettings } from '../../settings/global-settings-types'
import type { Repo } from '../../repository/repo-types'
import type { WorktreeMeta } from '../meta-types'
import { WORKTREE_META_PERSISTED_DEFAULTS } from '../metadata/meta-persisted-defaults'
import type { Worktree } from '../types'
import { buildKnownTopoWorkspaceLayouts, toDetectedWorktree } from './ownership'
import { EXTERNAL_WORKTREE_VISIBILITY_ROLLOUT_AT } from './external-worktree-visibility'
import { getHiddenExternalWorktrees } from './external-worktree-inbox'

const repo: Repo = {
  id: 'at',
  path: '/repos/AT',
  displayName: 'AT',
  badgeColor: '#14b8a6',
  addedAt: EXTERNAL_WORKTREE_VISIBILITY_ROLLOUT_AT + 1,
  kind: 'git',
  externalWorktreeVisibility: 'hide'
}

const settings: Pick<GlobalSettings, 'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory'> = {
  workspaceDir: '/topo/workspaces',
  nestWorkspaces: true,
  workspaceDirHistory: []
}

function worktreeAt(path: string): Worktree {
  return {
    id: `at::${path}`,
    repoId: 'at',
    path,
    head: 'abc',
    branch: 'refs/heads/fix/gateway-replay',
    isBare: false,
    isMainWorktree: false,
    displayName: 'gateway-fix',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    linkedGitLabMR: null,
    linkedGitLabIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    workspaceStatus: 'todo'
  }
}

function detect(path: string, meta?: Partial<WorktreeMeta>) {
  return toDetectedWorktree({
    repo,
    settings,
    worktree: worktreeAt(path),
    meta: meta && {
      ...WORKTREE_META_PERSISTED_DEFAULTS,
      displayName: '',
      comment: '',
      isUnread: false,
      sortOrder: 0,
      lastActivityAt: 0,
      ...meta
    },
    knownTopoLayouts: buildKnownTopoWorkspaceLayouts(settings, repo)
  })
}

describe('discovered worktrees adopted by a lineage parent', () => {
  const external = '/elsewhere/gateway-fix'
  const claudeScratch = '/repos/AT/.claude/worktrees/gateway-fix'

  it('stay hidden by the project policy until a parent adopts them', () => {
    expect(detect(external).visible).toBe(false)
    expect(detect(claudeScratch).visible).toBe(false)
  })

  it('show once adopted, over both the external and the agent-scratch policy', () => {
    const adopted = { instanceId: 'child', lineageAdoptedAt: 1 }
    expect(detect(external, adopted).visible).toBe(true)
    expect(detect(claudeScratch, adopted).visible).toBe(true)
  })

  it('stay out of the project "Hiding" notice while adopted', () => {
    const listing = {
      repoId: 'at',
      authoritative: true,
      source: 'git' as const,
      worktrees: [detect(external, { lineageAdoptedAt: 1 }), detect('/elsewhere/orphan')]
    }
    expect(getHiddenExternalWorktrees(listing).map((worktree) => worktree.path)).toEqual([
      '/elsewhere/orphan'
    ])
  })

  it('hide again after "Not related"', () => {
    expect(detect(external, { lineageAdoptedAt: 1, lineageAdoptionDismissedAt: 2 }).visible).toBe(
      false
    )
  })
})
