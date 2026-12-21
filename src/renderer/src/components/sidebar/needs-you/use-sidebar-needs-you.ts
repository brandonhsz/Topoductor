import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { subscribeBotAttention } from '@/lib/bot-catalog-attention'
import { readBotItemsNeedingOwner, readBotPairedServerAsk } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import {
  readPublishedBotNeedsYou,
  subscribeBotNeedsYou
} from '@/components/bots/bot-needs-you-published'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRepoMap } from '@/store/repos/use-repository-catalog'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { Bot } from '../../../../../shared/bot-types'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  getFolderWorkspaceHostIdentity,
  getFolderWorkspaceWorktreeHostId
} from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { isRepoHidden } from '../../../../../shared/project/catalog/hidden-projects'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { WorktreeStatus } from '../../../../../shared/worktree/row-display/worktree-status-rollup'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import { worktreeActivityKey } from '../workspace-card/activity/use-worktree-activity-statuses'
import { createWorktreeStatusMatchSelector } from '../workspace-card/activity/worktree-status-match-selector'

export type SidebarNeed =
  | { kind: 'bot'; key: string; name: string; bot: Bot }
  | {
      kind: 'workspace'
      key: string
      name: string
      id: string
      hostId: ExecutionHostId
      repo?: Repo
    }

type WorkspaceNeed = Extract<SidebarNeed, { kind: 'workspace' }>

const waitsOnYou = (status: WorktreeStatus): boolean => status === 'permission'

function subscribeToBotNeeds(listener: () => void): () => void {
  const stops = [subscribeBotAttention(listener), subscribeBotNeedsYou(listener)]
  return () => stops.forEach((stop) => stop())
}

/** Bots with items, asks or published needs; a home chat that waits is read with the workspaces. */
function useBotKeysWithNeeds(bots: readonly Bot[]): string {
  const read = useCallback(
    () =>
      bots
        .filter(
          (bot) =>
            (readPublishedBotNeedsYou(botRefKey(bot)) ?? 0) > 0 ||
            (readBotItemsNeedingOwner(bot) ?? 0) > 0 ||
            readBotPairedServerAsk(bot)
        )
        .map(botRefKey)
        .join('\n'),
    [bots]
  )
  return useSyncExternalStore(subscribeToBotNeeds, read, read)
}

/** Everything waiting on the user's answer: bots in list order, then workspaces, most recent first. */
export function useSidebarNeedsYou(botsShown: boolean): SidebarNeed[] {
  const listedBots = useBots(botsShown)
  const bots = useMemo(() => listedBots.filter((bot) => !bot.paused), [listedBots])
  const worktrees = useAllWorktrees()
  const folderWorkspaces = useAppStore((state) => selectFolderWorkspaces(state))
  const repoMap = useRepoMap()
  const workspaces = useMemo(() => {
    const listed: (WorkspaceNeed & { lastActivityAt: number })[] = []
    for (const worktree of worktrees) {
      const repo = repoMap.get(worktree.repoId)
      if (worktree.isArchived || (repo && isRepoHidden(repo))) {
        continue
      }
      const hostId = getWorktreeExecutionHostId(worktree, repo)
      listed.push({
        kind: 'workspace',
        key: worktreeActivityKey({ id: worktree.id, hostId }),
        name: worktree.displayName,
        id: worktree.id,
        hostId,
        repo,
        lastActivityAt: worktree.lastActivityAt
      })
    }
    for (const folder of folderWorkspaces) {
      if (!folder.isArchived) {
        listed.push({
          kind: 'workspace',
          key: getFolderWorkspaceHostIdentity(folder),
          name: folder.name,
          id: folderWorkspaceKey(folder.id),
          hostId: getFolderWorkspaceWorktreeHostId(folder),
          lastActivityAt: folder.lastActivityAt
        })
      }
    }
    return listed.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  }, [worktrees, folderWorkspaces, repoMap])
  const selectWaiting = useMemo(
    () => createWorktreeStatusMatchSelector(workspaces, waitsOnYou),
    [workspaces]
  )
  const waiting = useAppStore(selectWaiting)
  const botKeys = useBotKeysWithNeeds(bots)
  // Every listed home, paused ones too: a bot's home is never a workspace row.
  const openedAsBot = useMemo(
    () =>
      new Set<string>(
        listedBots.map((bot) =>
          composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(bot.folderWorkspaceId))
        )
      ),
    [listedBots]
  )
  return useMemo(() => {
    const withNeeds = new Set(botKeys.split('\n'))
    return [
      ...bots
        .filter(
          (bot) =>
            withNeeds.has(botRefKey(bot)) ||
            waiting.has(
              composeWorktreeHostIdentity(bot.hostId, folderWorkspaceKey(bot.folderWorkspaceId))
            )
        )
        .map((bot): SidebarNeed => ({ kind: 'bot', key: botRefKey(bot), name: bot.name, bot })),
      ...workspaces.filter(({ key }) => waiting.has(key) && !openedAsBot.has(key))
    ]
  }, [bots, botKeys, waiting, workspaces, openedAsBot])
}

export function useProjectNameForNeed(need: SidebarNeed): string | null {
  const multipleProjects = useAppStoreKey('repos', (repos) => repos.length > 1)
  return need.kind === 'workspace' && multipleProjects ? (need.repo?.displayName ?? null) : null
}
