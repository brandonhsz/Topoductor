import React from 'react'
import { Bell, Brain, Layers, type LucideIcon } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME } from '@/components/sidebar/chrome/sidebar-nav-controls'
import {
  isListRailItemActive,
  navigateFromRail,
  returnToTerminalView,
  type ListRailItemId
} from '@/components/app-rail/app-rail-navigation'
import { useActivityInboxAttention } from '@/components/activity/inbox/use-activity-inbox-dot'
import { useLocalBrainSky } from './use-local-brain-sky'

/** One row in the list's top navigation; the same anatomy as the sidebar's Tasks and Workflows rows. */
export function TopoSidebarNavRow({
  icon: Icon,
  label,
  active = false,
  pressed,
  trailing,
  onClick
}: {
  icon: LucideIcon
  label: string
  active?: boolean
  pressed?: boolean
  trailing?: React.ReactNode
  onClick: () => void
}): React.JSX.Element {
  const lit = active || pressed === true
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-pressed={pressed}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
        lit
          ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
      )}
    >
      <Icon
        className={cn('size-4 shrink-0', !lit && SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME)}
        strokeWidth={lit ? 2.25 : 1.75}
        aria-hidden
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  )
}

/** Workspaces and Activity are the list's two bodies: open the one picked, never collapse the list. */
function showListBody(item: ListRailItemId): void {
  navigateFromRail(() => {
    const state = useAppStore.getState()
    if (isListRailItemActive(state, item)) {
      return
    }
    returnToTerminalView({ getState: useAppStore.getState, setState: useAppStore.setState })
    useAppStore.getState().setSidebarBody(item === 'activity' ? 'agents' : 'workspaces')
  })
}

/** Its own leaf, so a change in what needs you re-renders only the dot. */
const ActivityAttentionDot = React.memo(function ActivityAttentionDot(): React.JSX.Element | null {
  const t = useTranslate()
  const { agents, bots } = useActivityInboxAttention()
  if (!agents && !bots) {
    return null
  }
  return (
    <span className="flex shrink-0 items-center pr-0.5">
      <span aria-hidden className="size-[7px] rounded-full bg-unread" />
      <span className="sr-only">{t('appRail.activityNew', 'New activity')}</span>
    </span>
  )
})

/** The rail's list destinations as rows at the top of the workspace list (Topo shell layout). */
export function TopoSidebarPrimaryNav(): React.JSX.Element {
  const t = useTranslate()
  const workspacesActive = useAppStoreFields(['activeView', 'sidebarBody'], (s) =>
    isListRailItemActive(s, 'workspaces')
  )
  const activityActive = useAppStoreFields(['activeView', 'sidebarBody'], (s) =>
    isListRailItemActive(s, 'activity')
  )
  return (
    <>
      <TopoSidebarNavRow
        icon={Layers}
        label={t('appRail.workspaces', 'Workspaces')}
        active={workspacesActive}
        onClick={() => showListBody('workspaces')}
      />
      <TopoSidebarNavRow
        icon={Bell}
        label={t('appRail.activity', 'Activity')}
        active={activityActive}
        trailing={<ActivityAttentionDot />}
        onClick={() => showListBody('activity')}
      />
    </>
  )
}

/** Second Brain's row; opens the same night sky as the rail button. */
export function TopoSidebarBrainNavRow(): React.JSX.Element {
  const t = useTranslate()
  const sky = useLocalBrainSky()
  return (
    <>
      <TopoSidebarNavRow
        icon={Brain}
        label={t('settings.brain.title', 'Second Brain')}
        pressed={sky.open}
        onClick={sky.show}
      />
      {sky.dialog}
    </>
  )
}
