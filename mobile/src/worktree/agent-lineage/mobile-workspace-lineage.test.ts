import { describe, expect, it } from 'vitest'
import { applyMobileWorkspaceLineage } from './mobile-workspace-lineage'
import type { Worktree } from '../workspace-list/workspace-list-types'

function worktree(overrides: Partial<Worktree> = {}): Worktree {
  return {
    workspaceKind: 'git',
    worktreeId: 'worktree',
    repoId: 'repo-1',
    repo: 'topo',
    branch: 'feature/mobile-parity',
    displayName: 'worktree',
    path: '/tmp/worktree',
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null,
    status: 'inactive',
    agents: [],
    ...overrides
  }
}

describe('applyMobileWorkspaceLineage', () => {
  it('counts children the host marks delegated apart from the others', () => {
    const parent = worktree({ worktreeId: 'parent' })
    const children = ['a', 'b', 'c'].map((id, index) =>
      worktree({
        worktreeId: id,
        parentWorktreeId: 'parent',
        ...(index > 0 ? { delegated: true as const } : {})
      })
    )

    const rows = applyMobileWorkspaceLineage([parent, ...children])

    expect(rows[0]?.view).toMatchObject({ lineageChildCount: 3, lineageDelegatedChildCount: 2 })
    expect(rows.slice(1).map((item) => item.view.lineageDelegatedChildCount)).toEqual([
      undefined,
      undefined,
      undefined
    ])
  })
})
