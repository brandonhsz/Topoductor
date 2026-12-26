import { useEffect, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getIntlLocaleForCopy } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { basename, dirname } from '@/lib/path'
import {
  getDeleteAgentHistorySearchEntry,
  getDeleteTopoChatsSearchEntry
} from '@/components/settings/agents/behavior/delete-agent-history-search'
import { readHostSettings } from '@/components/settings/host-scope/host-settings-read'
import type { HostSettingsReply } from '@/components/settings/host-scope/use-host-setting'
import { isWslUncPath } from '../../../../../../shared/file-access/wsl-paths'
import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { readHostOwnedSetting } from '../../../../../../shared/settings/host-owned-settings'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { resolveDeleteTargetGitContext } from './use-delete-worktree-status-hydration'

type ChatDeletionSetting =
  | 'deleteTopoChatsWithWorkspace'
  | 'deleteAgentTranscriptsWithWorkspace'
  | 'deleteChatHistoryWithWorkspace'

/** The host whose cleanup removes this workspace's chats (null: this app), or undefined when they are kept. */
function chatCleanupEnvironment(
  target: Worktree,
  repo: Repo | undefined,
  repos: readonly Repo[]
): string | null | undefined {
  const folder = target.taskFolderRoot ?? (repo && !isFolderRepo(repo) ? target.path : null)
  // Mirrors main's readWorkspaceParents: only folders inside `<workspaces root>/<repo name>` are swept.
  if (
    !repo ||
    !folder ||
    target.isMainWorktree ||
    isWslUncPath(folder) ||
    basename(dirname(folder)) !== basename(repo.path).replace(/\.git$/, '')
  ) {
    return undefined
  }
  const owner = resolveDeleteTargetGitContext(target, repos)
  if (!owner || owner.connectionId) {
    return undefined
  }
  return owner.target.kind === 'environment' ? owner.target.environmentId : null
}

function enabledChatDeletions(
  settings: Partial<HostSettingsReply>,
  repo: Repo | undefined
): ChatDeletionSetting[] {
  const topoChats = readHostOwnedSetting(settings, 'deleteTopoChatsWithWorkspace')
  // COMPAT: a host from before the split reports only the combined switch.
  if (topoChats === undefined) {
    return readHostOwnedSetting(settings, 'deleteChatHistoryWithWorkspace')
      ? ['deleteChatHistoryWithWorkspace']
      : []
  }
  const enabled: ChatDeletionSetting[] = []
  // A folder project's Topo chats belong to the project folder, which stays.
  if (topoChats && repo && !isFolderRepo(repo)) {
    enabled.push('deleteTopoChatsWithWorkspace')
  }
  if (readHostOwnedSetting(settings, 'deleteAgentTranscriptsWithWorkspace')) {
    enabled.push('deleteAgentTranscriptsWithWorkspace')
  }
  return enabled
}

function settingTitle(setting: ChatDeletionSetting, t: Translate): string {
  if (setting === 'deleteTopoChatsWithWorkspace') {
    return getDeleteTopoChatsSearchEntry().title
  }
  return setting === 'deleteAgentTranscriptsWithWorkspace'
    ? getDeleteAgentHistorySearchEntry().title
    : t(
        'components.settings.agents.deleteHistoryWithWorkspace.legacyTitle',
        'Delete agent chats with workspaces'
      )
}

/** One line naming the settings that delete these workspaces' chats too; null when every chat is kept. */
export function useDeleteWorktreeChatDeletion({
  isOpen,
  deleteTargets,
  repoMap
}: {
  isOpen: boolean
  deleteTargets: readonly Worktree[]
  repoMap: ReadonlyMap<string, Repo>
}): string | null {
  const t = useTranslate()
  const repos = useAppStoreKey('repos')
  const localSettings = useAppStoreKey('settings')
  const [remoteSettings, setRemoteSettings] = useState<ReadonlyMap<string, HostSettingsReply>>(
    new Map()
  )
  const cleanups = isOpen
    ? deleteTargets.map((target) => {
        const repo = repoMap.get(target.repoId)
        return { repo, environmentId: chatCleanupEnvironment(target, repo, repos) }
      })
    : []
  const environmentIds = [...new Set(cleanups.flatMap((cleanup) => cleanup.environmentId ?? []))]
  const environmentsKey = JSON.stringify(environmentIds.sort())

  useEffect(() => {
    let current = true
    const environments: string[] = JSON.parse(environmentsKey)
    const reads = environments.map((environmentId) => {
      const read = readHostSettings(environmentId)
      void read.result.then(
        ({ settings }) => {
          if (current) {
            setRemoteSettings((previous) => new Map(previous).set(environmentId, settings))
          }
        },
        (error: unknown) => {
          if (current) {
            console.warn('Could not read whether the host deletes chats with workspaces:', error)
          }
        }
      )
      return read
    })
    return () => {
      current = false
      for (const read of reads) {
        read.release()
      }
    }
  }, [environmentsKey])

  const enabledByTarget = cleanups.map(({ repo, environmentId }) => {
    const settings =
      environmentId === null
        ? localSettings
        : environmentId === undefined
          ? null
          : remoteSettings.get(environmentId)
    return settings ? enabledChatDeletions(settings, repo) : []
  })
  const settings = [...new Set(enabledByTarget.flat())]
  if (settings.length === 0) {
    return null
  }
  const copy = {
    count: settings.length,
    settings: new Intl.ListFormat(getIntlLocaleForCopy('worktree.delete.deletesChats'), {
      type: 'conjunction'
    }).format(settings.map((setting) => `“${settingTitle(setting, t)}”`))
  }
  return enabledByTarget.every((enabled) => enabled.length > 0)
    ? t(
        'worktree.delete.deletesChats',
        'Chats are permanently deleted too, because {{settings}} are on in Settings.',
        {
          ...copy,
          defaultValue_one:
            'Chats are permanently deleted too, because {{settings}} is on in Settings.'
        }
      )
    : t(
        'worktree.delete.deletesSomeChats',
        'Chats in some of these workspaces are permanently deleted too, because {{settings}} are on in Settings.',
        {
          ...copy,
          defaultValue_one:
            'Chats in some of these workspaces are permanently deleted too, because {{settings}} is on in Settings.'
        }
      )
}
