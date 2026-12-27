import { useRef } from 'react'
import { AppRail } from '@/components/app-rail/AppRail'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import type { VirtualizedScrollAnchor } from '@/lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { mascotAvatar, type BotMascotId } from '../../../../../shared/bot-avatar'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../../../shared/bots/sidebar/bot-sidebar-view'
import type { Bot } from '../../../../../shared/bot-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubBots } from '../../../component-fixtures/fixture-bots'
import Sidebar from '../index'

const HOUR = 60 * 60 * 1000

function bot(id: string, name: string, mascot: BotMascotId, sidebarOrder: number): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: mascotAvatar(mascot),
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    sidebarOrder,
    createdAt: 1,
    updatedAt: 1
  }
}

const BOTS = [
  bot('builder', 'Builder', 'MO1', 0),
  bot('reviewer', 'Reviewer', 'MO2', 1),
  bot('triage', 'Triage', 'MO3', 2),
  bot('docs', 'Docs', 'MO4', 3)
]

const repo = (id: string, displayName: string, badgeColor: string): Repo => ({
  id,
  path: `/home/me/${id}`,
  displayName,
  badgeColor,
  repoIcon: { type: 'letters', text: displayName[0]! },
  addedAt: 1
})

const workspace = (repoId: string, displayName: string, idleHours: number) =>
  makeWorktree({
    id: `${repoId}::/${displayName}`,
    repoId,
    hostId: 'local',
    path: `/home/me/${displayName}`,
    branch: `refs/heads/${displayName}`,
    displayName,
    lastActivityAt: Date.now() - idleHours * HOUR
  })

const APP = [
  workspace('app', 'sidebar-redesign', 0),
  workspace('app', 'ssh-passwords', 0.2),
  workspace('app', 'release-notes', 40),
  workspace('app', 'port-forwarding', 60),
  workspace('app', 'upstream-sync', 90)
]
const SITE = [
  workspace('site', 'new-home-page', 1),
  workspace('site', 'pricing-table', 50),
  workspace('site', 'seo-pass', 70)
]
const WAITING = [folderWorkspaceKey('fw-reviewer'), APP[1]!.id]

function SidebarWithRail(): React.JSX.Element {
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  return (
    <ConfirmationDialogProvider>
      <div className="flex bg-background" style={{ height: 680 }}>
        <AppRail listVisible />
        <Sidebar
          worktreeScrollOffsetRef={scrollOffsetRef}
          worktreeScrollAnchorRef={scrollAnchorRef}
        />
      </div>
    </ConfirmationDialogProvider>
  )
}

function seedStore(waiting: readonly string[], opened: readonly string[]): void {
  stubBots(BOTS)
  useAppStore.setState((state) => ({
    ...(state.settings ? { settings: { ...state.settings, experimentalAppRail: true } } : {}),
    sidebarOpen: true,
    sidebarWidth: 290,
    groupBy: 'repo',
    botSidebarView: { ...DEFAULT_BOT_SIDEBAR_VIEW, layout: 'grid' },
    collapsedGroups: new Set(opened),
    startupWorktreeRefreshCompleted: true,
    repos: [repo('app', 'Topoductor', '#f97316'), repo('site', 'Website', '#0ea5e9')],
    worktreesByRepo: { app: APP, site: SITE },
    activeWorktreeId: APP[0]!.id,
    folderWorkspaces: BOTS.map((owner) =>
      makeFolderWorkspace({
        id: owner.folderWorkspaceId,
        projectGroupId: 'bots',
        name: owner.name,
        folderPath: `/home/me/.topo/bots/${owner.folder}`
      })
    ),
    tabsByWorktree: Object.fromEntries(
      waiting.map((id) => [
        id,
        [makeTab({ id: `tab:${id}`, worktreeId: id, title: 'codex permission' })]
      ])
    ),
    ptyIdsByTabId: Object.fromEntries(waiting.map((id) => [`tab:${id}`, [`pty:${id}`]]))
  }))
}

/** A bot and a workspace wait on an answer; each project folds what has been quiet for a day. */
export const waiting = defineFixture({
  width: 360,
  setup: () => seedStore(WAITING, []),
  render: () => <SidebarWithRail />
})

/** Nothing waits, so the section is gone; one project's inactive workspaces are open. */
export const nothingWaiting = defineFixture({
  width: 360,
  setup: () => seedStore([], ['inactive-opened:repo:app']),
  render: () => <SidebarWithRail />
})
