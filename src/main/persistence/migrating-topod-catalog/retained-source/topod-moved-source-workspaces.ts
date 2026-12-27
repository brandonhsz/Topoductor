// The workspaces a move took out of an SSH host whose old catalog an older Topo changed: the server's
// windows show them, so nothing of their old session may be drawn here.
import {
  parseExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { TopodMigrationSourceCutover } from '../../../../shared/topod-migration/topod-migration-source-cutover'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { getSshTargetsRevision } from '../../leasing-ssh-ptys/ssh-target-state'
import type { Store } from '../../loading-store/store'
import {
  getTopodMigrationJournalRevision,
  listTopodMigrationCutoverChainForTarget
} from '../cutover-journals/topod-migration-cutover-journal'
import { topodMigrationCatalogIds } from '../source/catalog/topod-migration-manifest-export'
import { appUserDataPath } from '../source/catalog/topod-source-visibility'

type SshTargetStore = Partial<Pick<Store, 'getSshTargets'>>

export const committedMovesOutOf = (targetId: string): TopodMigrationSourceCutover[] =>
  listTopodMigrationCutoverChainForTarget(appUserDataPath(), targetId).filter(
    ({ phase }) => phase === 'destination-committed' || phase === 'source-retired'
  )

function movesOutOfChangedSource(
  store: SshTargetStore,
  targetId: string
): TopodMigrationSourceCutover[] {
  const target = store.getSshTargets?.().find(({ id }) => id === targetId)
  return target?.topodFence?.sourceChangedAt ? committedMovesOutOf(targetId) : []
}

type MovedOut = { moves: string; has: (workspaceId: string) => boolean }

/** Null when no move took anything out of this host, or its session is hidden as a whole. */
export function workspacesMovedOutOf(
  store: SshTargetStore,
  hostId: string | null | undefined
): MovedOut | null {
  const host = parseExecutionHostId(hostId)
  const moves = host?.kind === 'ssh' ? movesOutOfChangedSource(store, host.targetId) : []
  if (moves.length === 0) {
    return null
  }
  const moved = topodMigrationCatalogIds(moves.map(({ manifest }) => manifest.payload))
  const folders = new Set<string>([...moved.folderWorkspaceIds].map(folderWorkspaceKey))
  return {
    moves: moves.map(({ migrationId }) => migrationId).join(),
    has: (workspaceId) =>
      folders.has(workspaceId) || moved.repositoryIds.has(getRepoIdFromWorktreeId(workspaceId))
  }
}

/** Cached per journal and target revision: the layout stream asks for every workspace it routes. */
export class MovedSourceWorkspaceCache {
  private store: SshTargetStore | null = null
  private revision = ''
  private byHost = new Map<ExecutionHostId, MovedOut>()

  private current(store: SshTargetStore | null): ReadonlyMap<ExecutionHostId, MovedOut> {
    const revision = `${getTopodMigrationJournalRevision()}:${getSshTargetsRevision()}`
    if (store !== this.store || revision !== this.revision) {
      this.store = store
      this.revision = revision
      this.byHost = new Map(
        (store?.getSshTargets?.() ?? []).flatMap(({ id }) => {
          const hostId = toSshExecutionHostId(id)
          const moved = store && workspacesMovedOutOf(store, hostId)
          return moved ? [[hostId, moved] as const] : []
        })
      )
    }
    return this.byHost
  }

  has(store: SshTargetStore | null, hostId: string, workspaceId: string): boolean {
    const host = parseExecutionHostId(hostId)
    return host?.kind === 'ssh' && this.current(store).get(host.id)?.has(workspaceId) === true
  }

  refresh(store: SshTargetStore | null, invalidate: (hostId: ExecutionHostId) => void): void {
    const previous = this.byHost
    const next = this.current(store)
    for (const hostId of new Set([...previous.keys(), ...next.keys()])) {
      if (previous.get(hostId)?.moves !== next.get(hostId)?.moves) {
        invalidate(hostId)
      }
    }
  }
}
