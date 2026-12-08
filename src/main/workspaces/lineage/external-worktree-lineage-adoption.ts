import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  LOCAL_EXECUTION_HOST_ID,
  getRepoExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../../shared/file-access/cross-platform-path'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { splitWorktreeId } from '../../../shared/worktree/id'
import { hostWorktreeTarget } from '../../../shared/worktree/host-qualified-identity'
import { areRuntimePathsEqual } from '../../../shared/worktree/visibility/ownership'
import type { Repo } from '../../../shared/repository/repo-types'
import type { DetectedWorktreeListResult } from '../../../shared/worktree/types'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'

const OBSERVATION_COOLDOWN_MS = 60_000
const MAX_TRACKED_OBSERVATIONS = 500

type AdoptionStore = Pick<
  RuntimeStore,
  'getRepos' | 'getWorktreeMeta' | 'getWorktreeMetaForHost' | 'setWorktreeMeta'
> &
  Required<Pick<RuntimeStore, 'getWorktreeLineage' | 'setWorktreeLineage'>>

export type ExternalWorktreeLineageAdoptionPorts = {
  getStore: () => AdoptionStore | null
  listDetected: (repo: Repo) => Promise<DetectedWorktreeListResult>
  /** Called once per adoption with both projects, so each list re-reads the catalog. */
  onAdopted: (repoIds: readonly string[]) => void
  /** Linked-worktree lookup; injectable for tests. */
  locateLinkedWorktree?: (path: string) => Promise<LinkedWorktreeLocation | null>
  now?: () => number
}

export type LinkedWorktreeLocation = {
  worktreePath: string
  /** The repo's shared `.git` directory. */
  commonGitDir: string
}

/**
 * Finds the linked worktree holding `path` (a dir or file) from its `.git` file. A main checkout
 * has a `.git` directory instead, and is never a discovered child.
 */
export async function locateLinkedWorktree(path: string): Promise<LinkedWorktreeLocation | null> {
  let dir = resolve(path)
  for (;;) {
    const marker = join(dir, '.git')
    const info = await stat(marker).catch(() => null)
    if (info?.isDirectory()) {
      return null
    }
    if (info?.isFile()) {
      const match = /^gitdir:\s*(.+)$/m.exec(await readFile(marker, 'utf8').catch(() => ''))
      if (!match) {
        return null
      }
      const gitDir = match[1].trim()
      const absoluteGitDir = isAbsolute(gitDir) ? gitDir : resolve(dir, gitDir)
      // <common>/worktrees/<name>
      return { worktreePath: dir, commonGitDir: dirname(dirname(absoluteGitDir)) }
    }
    const parent = dirname(dir)
    if (parent === dir) {
      return null
    }
    dir = parent
  }
}

function isLocalGitRepo(repo: Repo): boolean {
  return !isFolderRepo(repo) && getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID
}

/**
 * Adopts a discovered worktree as a lineage child of the workspace whose agent works in it (its cwd
 * or files it edits), so it shows under that parent (in any project) instead of only behind its
 * project's "Hiding" notice.
 * The link is `inferred` until the person confirms it; "Not related" detaches and keeps it hidden.
 */
export function createExternalWorktreeLineageAdopter(ports: ExternalWorktreeLineageAdoptionPorts) {
  const lastSeenAt = new Map<string, number>()
  const now = ports.now ?? Date.now
  const locate = ports.locateLinkedWorktree ?? locateLinkedWorktree

  function claimObservation(key: string): boolean {
    const at = now()
    const previous = lastSeenAt.get(key)
    if (previous !== undefined && at - previous < OBSERVATION_COOLDOWN_MS) {
      return false
    }
    if (lastSeenAt.size >= MAX_TRACKED_OBSERVATIONS) {
      lastSeenAt.clear()
    }
    lastSeenAt.set(key, at)
    return true
  }

  async function observe(observation: { worktreeId: string; path: string }): Promise<void> {
    const parent = splitWorktreeId(observation.worktreeId)
    if (!parent || relativePathInsideRoot(parent.worktreePath, observation.path) !== null) {
      return
    }
    if (!claimObservation(`${observation.worktreeId}\0${observation.path}`)) {
      return
    }
    const store = ports.getStore()
    if (!store) {
      return
    }
    const repos = store.getRepos()
    const parentRepo = repos.find((repo) => repo.id === parent.repoId && isLocalGitRepo(repo))
    const parentMeta =
      store.getWorktreeMetaForHost?.(observation.worktreeId, LOCAL_EXECUTION_HOST_ID) ??
      store.getWorktreeMeta(observation.worktreeId)
    if (!parentRepo || !parentMeta?.instanceId) {
      return
    }
    const location = await locate(observation.path)
    // Many edited files share one worktree; list its project once per cooldown.
    if (
      !location ||
      !claimObservation(`${observation.worktreeId}\0worktree\0${location.worktreePath}`)
    ) {
      return
    }
    const childRepo = repos.find(
      (repo) =>
        isLocalGitRepo(repo) && areRuntimePathsEqual(join(repo.path, '.git'), location.commonGitDir)
    )
    if (!childRepo) {
      return
    }
    const listing = await ports.listDetected(childRepo)
    const child = listing.worktrees.find((worktree) =>
      areRuntimePathsEqual(worktree.path, location.worktreePath)
    )
    if (
      !listing.authoritative ||
      !child ||
      child.selectedCheckout ||
      child.ownership === 'topo-managed' ||
      child.id === observation.worktreeId
    ) {
      return
    }
    // Re-read after the awaits: a concurrent observation or a person may have decided meanwhile.
    const childMeta =
      store.getWorktreeMetaForHost?.(child.id, LOCAL_EXECUTION_HOST_ID) ??
      store.getWorktreeMeta(child.id)
    if (store.getWorktreeLineage(child.id) || childMeta?.lineageAdoptionDismissedAt !== undefined) {
      return
    }
    const target = hostWorktreeTarget({ id: child.id, hostId: LOCAL_EXECUTION_HOST_ID })
    const adoptedAt = now()
    const written = store.setWorktreeMeta(target, { lineageAdoptedAt: adoptedAt })
    if (!written.instanceId) {
      return
    }
    store.setWorktreeLineage(target, {
      worktreeId: child.id,
      worktreeInstanceId: written.instanceId,
      parentWorktreeId: observation.worktreeId,
      parentWorktreeInstanceId: parentMeta.instanceId,
      origin: 'cli',
      capture: { source: 'cwd-context', confidence: 'inferred' },
      createdAt: adoptedAt
    })
    ports.onAdopted([...new Set([childRepo.id, parentRepo.id])])
  }

  return { observe }
}
