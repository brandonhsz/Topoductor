import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { WorktreeLineage } from '../../../shared/worktree/lineage-types'
import type { WorktreeMeta } from '../../../shared/worktree/meta-types'
import { WORKTREE_META_PERSISTED_DEFAULTS } from '../../../shared/worktree/metadata/meta-persisted-defaults'
import { pruneLineageForMissingRepoWorktrees } from './worktree-lineage-pruning'

const topo: Repo = {
  id: 'topo',
  path: '/repos/topo',
  displayName: 'topo',
  badgeColor: '#f97316',
  addedAt: 1,
  kind: 'git'
}
const PARENT_ID = 'topo::/work/angelfish'
const CHILD_ID = 'at::/repos/AT/.claude/worktrees/gateway-fix'

function metaWith(fields: Partial<WorktreeMeta>): WorktreeMeta {
  return {
    ...WORKTREE_META_PERSISTED_DEFAULTS,
    displayName: '',
    comment: '',
    isUnread: false,
    sortOrder: 0,
    lastActivityAt: 0,
    ...fields
  }
}

function storeWith(childMeta: Partial<WorktreeMeta>) {
  const meta = new Map<string, WorktreeMeta>([
    [PARENT_ID, metaWith({ instanceId: 'parent-instance', hostId: 'local' })],
    [CHILD_ID, metaWith(childMeta)]
  ])
  const lineage = new Map<string, WorktreeLineage>([
    [
      CHILD_ID,
      {
        worktreeId: CHILD_ID,
        worktreeInstanceId: 'child-instance',
        parentWorktreeId: PARENT_ID,
        parentWorktreeInstanceId: 'parent-instance',
        origin: 'cli',
        capture: { source: 'cwd-context', confidence: 'inferred' },
        createdAt: 1
      }
    ]
  ])
  const store: Parameters<typeof pruneLineageForMissingRepoWorktrees>[0] = {
    getRepos: () => [topo],
    getWorktreeMeta: (id) => meta.get(id),
    setWorktreeMeta: (target, updates) => {
      const next = metaWith({ ...meta.get(target.id), ...updates })
      meta.set(target.id, next)
      return next
    },
    getAllWorktreeLineage: () => Object.fromEntries(lineage),
    removeWorktreeLineage: (target) => {
      lineage.delete(target.id)
    }
  }
  return { meta, lineage, store }
}

describe('pruning a missing parent of an adopted discovered worktree', () => {
  it('detaches the child and hides it again in its project', () => {
    const { store, meta, lineage } = storeWith({
      instanceId: 'child-instance',
      hostId: 'local',
      lineageAdoptedAt: 1
    })
    pruneLineageForMissingRepoWorktrees(store, topo, [
      { path: '/repos/topo', branch: 'main', head: 'a', isBare: false, isMainWorktree: true }
    ])
    expect(lineage.has(CHILD_ID)).toBe(false)
    expect(meta.get(CHILD_ID)?.lineageAdoptedAt).toBeUndefined()
  })

  it('leaves an ordinary child record to the existing identity rotation', () => {
    const { store, lineage } = storeWith({ instanceId: 'child-instance', hostId: 'local' })
    pruneLineageForMissingRepoWorktrees(store, topo, [
      { path: '/repos/topo', branch: 'main', head: 'a', isBare: false, isMainWorktree: true }
    ])
    expect(lineage.has(CHILD_ID)).toBe(true)
  })
})
