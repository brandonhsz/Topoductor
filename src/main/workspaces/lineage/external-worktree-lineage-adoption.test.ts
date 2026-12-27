import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { WorktreeLineage } from '../../../shared/worktree/lineage-types'
import type { WorktreeMeta } from '../../../shared/worktree/meta-types'
import { WORKTREE_META_PERSISTED_DEFAULTS } from '../../../shared/worktree/metadata/meta-persisted-defaults'
import type { DetectedWorktree, DetectedWorktreeListResult } from '../../../shared/worktree/types'
import {
  createExternalWorktreeLineageAdopter,
  type ExternalWorktreeLineageAdoptionPorts,
  locateLinkedWorktree,
  type LinkedWorktreeLocation
} from './external-worktree-lineage-adoption'

const topo: Repo = {
  id: 'topo',
  path: '/repos/topo',
  displayName: 'topo',
  badgeColor: '#f97316',
  addedAt: 1,
  kind: 'git'
}
const at: Repo = {
  id: 'at',
  path: '/repos/AT',
  displayName: 'AT',
  badgeColor: '#14b8a6',
  addedAt: 1,
  kind: 'git'
}
const PARENT_ID = 'topo::/work/angelfish'
const CHILD_PATH = '/repos/AT/.claude/worktrees/gateway-fix'
const CHILD_ID = `at::${CHILD_PATH}`

function detected(path: string, overrides: Partial<DetectedWorktree> = {}): DetectedWorktree {
  return {
    id: `at::${path}`,
    repoId: 'at',
    path,
    head: 'abc',
    branch: 'refs/heads/fix',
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
    workspaceStatus: 'todo',
    ownership: 'agent-scratch',
    selectedCheckout: false,
    visible: false,
    ...overrides
  }
}

type AdoptionStore = NonNullable<ReturnType<ExternalWorktreeLineageAdoptionPorts['getStore']>>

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

function setup(
  options: {
    childMeta?: Partial<WorktreeMeta>
    lineage?: WorktreeLineage
    worktrees?: DetectedWorktree[]
    location?: LinkedWorktreeLocation | null
  } = {}
) {
  const meta = new Map<string, WorktreeMeta>([
    [PARENT_ID, metaWith({ instanceId: 'parent-instance' })]
  ])
  if (options.childMeta) {
    meta.set(CHILD_ID, metaWith(options.childMeta))
  }
  const lineage = new Map<string, WorktreeLineage>()
  if (options.lineage) {
    lineage.set(CHILD_ID, options.lineage)
  }
  const setWorktreeMeta = vi.fn((target: { id: string }, updates: Partial<WorktreeMeta>) => {
    const next = metaWith({ instanceId: 'child-instance', ...meta.get(target.id), ...updates })
    meta.set(target.id, next)
    return next
  })
  const setWorktreeLineage = vi.fn((target: { id: string }, record: WorktreeLineage) => {
    lineage.set(target.id, record)
    return record
  })
  const getRepos = vi.fn(() => [topo, at])
  const store: AdoptionStore = {
    getRepos,
    getWorktreeMeta: (id) => meta.get(id),
    getWorktreeMetaForHost: () => undefined,
    setWorktreeMeta,
    getWorktreeLineage: (id) => lineage.get(id),
    setWorktreeLineage
  }
  const listing: DetectedWorktreeListResult = {
    repoId: 'at',
    authoritative: true,
    source: 'git',
    worktrees: options.worktrees ?? [
      detected('/repos/AT', { selectedCheckout: true, isMainWorktree: true, visible: true }),
      detected(CHILD_PATH)
    ]
  }
  const onAdopted = vi.fn()
  const listDetected = vi.fn(async () => listing)
  const adopter = createExternalWorktreeLineageAdopter({
    getStore: () => store,
    listDetected,
    onAdopted,
    locateLinkedWorktree: async () =>
      options.location === undefined
        ? { worktreePath: CHILD_PATH, commonGitDir: '/repos/AT/.git' }
        : options.location
  })
  return {
    adopter,
    store: { getRepos, setWorktreeMeta, setWorktreeLineage },
    lineage,
    meta,
    onAdopted,
    listDetected
  }
}

describe('external worktree lineage adoption', () => {
  it('nests a discovered worktree under the workspace whose agent works in it', async () => {
    const { adopter, lineage, meta, onAdopted } = setup()
    await adopter.observe({ worktreeId: PARENT_ID, path: `${CHILD_PATH}/src` })

    expect(meta.get(CHILD_ID)?.lineageAdoptedAt).toEqual(expect.any(Number))
    expect(lineage.get(CHILD_ID)).toMatchObject({
      worktreeId: CHILD_ID,
      worktreeInstanceId: 'child-instance',
      parentWorktreeId: PARENT_ID,
      parentWorktreeInstanceId: 'parent-instance',
      capture: { source: 'cwd-context', confidence: 'inferred' }
    })
    expect(onAdopted).toHaveBeenCalledWith(['at', 'topo'])
  })

  it('ignores an agent working inside its own workspace', async () => {
    const { adopter, store } = setup()
    await adopter.observe({ worktreeId: PARENT_ID, path: '/work/angelfish/src' })
    expect(store.setWorktreeMeta).not.toHaveBeenCalled()
  })

  it('never adopts a main checkout, a Topo-made worktree or a refused one', async () => {
    for (const options of [
      { location: null },
      { worktrees: [detected(CHILD_PATH, { ownership: 'topo-managed' })] },
      { childMeta: { lineageAdoptionDismissedAt: 5 } }
    ]) {
      const { adopter, store } = setup(options)
      await adopter.observe({ worktreeId: PARENT_ID, path: CHILD_PATH })
      expect(store.setWorktreeLineage).not.toHaveBeenCalled()
    }
  })

  it('keeps a parent the worktree already has', async () => {
    const existing = {
      worktreeId: CHILD_ID,
      worktreeInstanceId: 'child-instance',
      parentWorktreeId: 'topo::/work/other',
      parentWorktreeInstanceId: 'other',
      origin: 'manual',
      capture: { source: 'manual-action', confidence: 'explicit' },
      createdAt: 1
    } satisfies WorktreeLineage
    const { adopter, store } = setup({ lineage: existing })
    await adopter.observe({ worktreeId: PARENT_ID, path: CHILD_PATH })
    expect(store.setWorktreeLineage).not.toHaveBeenCalled()
  })

  it('looks a repeated observation up once per cooldown', async () => {
    const { adopter, store } = setup({ location: null })
    await adopter.observe({ worktreeId: PARENT_ID, path: '/tmp/scratch' })
    await adopter.observe({ worktreeId: PARENT_ID, path: '/tmp/scratch' })
    expect(store.getRepos).toHaveBeenCalledTimes(1)
  })
})

describe('locateLinkedWorktree', () => {
  let root: string | undefined
  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('finds the linked worktree and its repo from the .git file', async () => {
    root = await mkdtemp(join(tmpdir(), 'topo-linked-worktree-'))
    const worktree = join(root, 'gateway-fix')
    await mkdir(join(worktree, 'src'), { recursive: true })
    const gitDir = join(root, 'repo', '.git', 'worktrees', 'gateway-fix')
    await writeFile(join(worktree, '.git'), `gitdir: ${gitDir}\n`)

    expect(await locateLinkedWorktree(join(worktree, 'src'))).toEqual({
      worktreePath: worktree,
      commonGitDir: join(root, 'repo', '.git')
    })
  })

  it('refuses a main checkout', async () => {
    root = await mkdtemp(join(tmpdir(), 'topo-linked-worktree-'))
    await mkdir(join(root, '.git'))
    expect(await locateLinkedWorktree(root)).toBeNull()
  })
})
