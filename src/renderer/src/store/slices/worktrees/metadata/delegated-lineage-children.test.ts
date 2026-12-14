import { describe, expect, it } from 'vitest'
import type {
  CrossStoreWorkspaceLineage,
  WorkspaceLineage,
  WorktreeLineage,
  WorktreeLineageOrigin
} from '../../../../../../shared/worktree/lineage-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { selectIsDelegatedLineageChild } from './delegated-lineage-children'

const capture = { source: 'orchestration-context', confidence: 'explicit' } as const

function row(id: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    id,
    hostId: 'local',
    instanceId: `${id}-instance`,
    repoId: 'r',
    path: `/${id}`,
    head: 'abc',
    branch: id,
    isBare: false,
    isMainWorktree: false,
    displayName: id,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    ...overrides
  }
}

function worktreeLineage(id: string, origin: WorktreeLineageOrigin): WorktreeLineage {
  return {
    worktreeId: id,
    worktreeInstanceId: `${id}-instance`,
    parentWorktreeId: 'parent',
    parentWorktreeInstanceId: 'parent-instance',
    origin,
    capture,
    createdAt: 0
  }
}

const folderRecord: WorkspaceLineage = {
  childWorkspaceKey: 'worktree:in-folder',
  childInstanceId: 'in-folder-instance',
  parentWorkspaceKey: 'folder:f',
  parentInstanceId: null,
  origin: 'orchestration',
  capture,
  createdAt: 0
}

const crossStoreRecord: CrossStoreWorkspaceLineage = {
  childWorkspaceKey: 'worktree:remote',
  childInstanceId: 'remote-instance',
  parent: { installationId: 'desktop', workspaceKey: 'worktree:parent', instanceId: 'p' },
  origin: 'orchestration',
  capture,
  createdAt: 0
}

const state = {
  worktreeLineageById: {
    worker: worktreeLineage('worker', 'orchestration'),
    manual: worktreeLineage('manual', 'manual')
  },
  workspaceLineageByChildKey: { 'worktree:in-folder': folderRecord },
  crossStoreLineageByStoreKey: { env: { 'worktree:remote': crossStoreRecord } }
}

describe('selectIsDelegatedLineageChild', () => {
  const isDelegated = selectIsDelegatedLineageChild(state)

  it('reads orchestration off each record that nests a row', () => {
    expect(isDelegated(row('worker'))).toBe(true)
    expect(isDelegated(row('in-folder'))).toBe(true)
    expect(isDelegated(row('remote', { hostId: 'runtime:env' }))).toBe(true)
  })

  it('counts other origins and unrelated rows as plain children', () => {
    expect(isDelegated(row('manual'))).toBe(false)
    expect(isDelegated(row('standalone'))).toBe(false)
    // Another store's record belongs to that store's rows only.
    expect(isDelegated(row('remote'))).toBe(false)
  })

  it('ignores a folder record a newer workspace at the same path replaced', () => {
    expect(isDelegated(row('in-folder', { instanceId: 'newer-instance' }))).toBe(false)
  })

  it('keeps one predicate while the records are unchanged', () => {
    expect(selectIsDelegatedLineageChild({ ...state })).toBe(isDelegated)
    expect(selectIsDelegatedLineageChild({ ...state, worktreeLineageById: {} })).not.toBe(
      isDelegated
    )
  })
})
