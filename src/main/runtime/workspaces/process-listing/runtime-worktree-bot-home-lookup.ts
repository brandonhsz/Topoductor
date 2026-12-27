import type { Worktree } from '../../../../shared/worktree/types'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import {
  folderWorkspaceKey,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { botOwnerOf } from '../../../bots/workspaces/bot-workspace-place'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { knownHostInstallationId } from '../../hosts/platform-probe/host-descriptor'
import { getCanonicalUserDataPath } from '../../../persistence/loading-store/user-data-path'
import type { ResolvedWorktree } from '../catalog/runtime-worktree-path-identity'

type BotLookupRow = Worktree & Partial<Pick<ResolvedWorktree, 'parentWorktreeId' | 'lineage'>>

/** The bot a workspace is under, resolved through the host's single `botOwnerOf` resolver. */
export function botOwnerLookup(store: RuntimeStore | null, worktrees: readonly ResolvedWorktree[]) {
  const bots = store?.getBots?.() ?? []
  if (bots.length === 0) {
    return (): { bot?: string; botHome?: true } => ({})
  }
  const botByHome = new Map(bots.map((b) => [folderWorkspaceKey(b.folderWorkspaceId), b.name]))
  const homeOf = botHomeLookup(store, worktrees)
  return (key: WorkspaceKey, worktree: BotLookupRow): { bot?: string; botHome?: true } => {
    const home = homeOf(key, worktree)
    const bot = home ? botByHome.get(home) : undefined
    return bot ? (home === key ? { bot, botHome: true } : { bot }) : {}
  }
}

/** The local bot home a workspace belongs to, resolved via `botOwnerOf` (stamp or chain). */
export function botHomeLookup(
  store: RuntimeStore | null,
  worktrees: readonly BotLookupRow[],
  ownInstallationId = knownHostInstallationId(getCanonicalUserDataPath())
): (key: WorkspaceKey, worktree: BotLookupRow) => WorkspaceKey | undefined {
  const homeByBotId = new Map(
    (store?.getBots?.() ?? []).map((b) => [b.id, folderWorkspaceKey(b.folderWorkspaceId)])
  )
  const opts = {
    ownInstallationId,
    rowsByHostIdentity: new Map(worktrees.map((row) => [getWorktreeHostIdentity(row), row]))
  }
  return (key, worktree) => {
    const owner = botOwnerOf(
      store,
      {
        ...worktree,
        workspaceId: key,
        executionHostId: worktree.identity?.executionHostId ?? worktree.hostId,
        lineageOrigin: worktree.lineage?.origin
      },
      opts
    )
    return owner?.kind === 'bot' &&
      (!ownInstallationId || !owner.installationId || owner.installationId === ownInstallationId)
      ? homeByBotId.get(owner.botId)
      : undefined
  }
}
