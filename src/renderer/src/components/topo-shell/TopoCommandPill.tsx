import React from 'react'
import { Search } from 'lucide-react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useActiveRepo } from '@/store/repos/use-repository-catalog'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import {
  useShortcutKeyComboDetails,
  type ShortcutKeyComboDetails
} from '@/lib/keyboard/useShortcutLabel'
import { RepoMark, type RepoMarkRepo } from '@/components/repo/RepoMark'
import { resolveWorktreeDisplayName } from '@/lib/workspace/display/worktree-default-display-name'
import { appStoreActions } from '@/store/actions'

export type TopoCommandPillCrumb = {
  repo: RepoMarkRepo | null
  workspaceName: string
}

/** The breadcrumb for the workspace on screen, or null on pages and with no workspace open. */
export function useTopoCommandPillCrumb(): TopoCommandPillCrumb | null {
  const onWorkspace = useAppStoreKey('activeView', (view) => view === 'terminal')
  const worktree = useActiveWorktree()
  const repo = useActiveRepo()
  const workspaceName = worktree ? resolveWorktreeDisplayName(worktree) || null : null
  if (!onWorkspace || !workspaceName) {
    return null
  }
  return { repo, workspaceName }
}

export function TopoCommandPillView({
  crumb,
  shortcuts,
  onOpen,
  className
}: {
  crumb: TopoCommandPillCrumb | null
  shortcuts: readonly ShortcutKeyComboDetails[]
  onOpen: () => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const searchLabel = t('topoShell.commandPill.search', 'Search')
  const label = crumb
    ? t('topoShell.commandPill.label', 'Search or jump to… Current: {{workspace}}', {
        workspace: crumb.repo
          ? `${crumb.repo.displayName} / ${crumb.workspaceName}`
          : crumb.workspaceName
      })
    : t('topoShell.commandPill.emptyLabel', 'Search or jump to…')
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      data-topo-command-pill=""
      className={cn(
        'group flex h-7 w-full min-w-0 items-center gap-2 rounded-md border border-worktree-sidebar-border bg-worktree-sidebar-foreground/[0.045] pr-1 pl-2.5 text-left text-[13px] tracking-tight text-worktree-sidebar-foreground/60 transition-colors outline-none [-webkit-app-region:no-drag] hover:bg-worktree-sidebar-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
    >
      <Search className="size-3.5 shrink-0 opacity-70" strokeWidth={2} aria-hidden />
      {crumb ? (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {crumb.repo ? (
            <>
              <RepoMark repo={crumb.repo} size="md" />
              <span className="max-w-[40%] shrink-0 truncate font-medium text-worktree-sidebar-foreground/75">
                {crumb.repo.displayName}
              </span>
              <span aria-hidden className="shrink-0 text-worktree-sidebar-foreground/35">
                /
              </span>
            </>
          ) : null}
          <span className="min-w-0 truncate font-medium text-worktree-sidebar-foreground/90">
            {crumb.workspaceName}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{searchLabel}</span>
      )}
      {shortcuts.length > 0 ? (
        <span className="pointer-events-none flex shrink-0 items-center gap-1">
          {shortcuts.map((combo) => (
            <ShortcutKeyCombo
              key={combo.keys.join('-')}
              keys={combo.keys}
              doubleTap={combo.doubleTap}
              size="compact"
            />
          ))}
        </span>
      ) : null}
    </button>
  )
}

/** The top bar's command pill: names the workspace on screen and opens the jump palette (Search). */
export function TopoCommandPill({ className }: { className?: string }): React.JSX.Element {
  const crumb = useTopoCommandPillCrumb()
  const shortcuts = useShortcutKeyComboDetails('worktree.palette')
  return (
    <TopoCommandPillView
      crumb={crumb}
      shortcuts={shortcuts}
      onOpen={() => appStoreActions.openModal('worktree-palette')}
      className={className}
    />
  )
}
