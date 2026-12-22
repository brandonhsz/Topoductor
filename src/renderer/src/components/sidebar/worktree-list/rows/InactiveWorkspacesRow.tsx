import React from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { InactiveWorkspacesRow } from '../../../../../../shared/sidebar-list/row-types'
import { getVirtualRowTransform } from '../viewport/virtual-rows'
import { getProjectGroupHeaderPaddingLeft } from './indentation'

function InactiveWorkspacesLine({
  row,
  onToggle
}: {
  row: InactiveWorkspacesRow
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      aria-expanded={!row.collapsed}
      data-inactive-workspaces={row.key}
      onClick={onToggle}
      style={{ paddingLeft: getProjectGroupHeaderPaddingLeft(row.groupDepth) }}
      className="mx-1 flex h-7 w-[calc(100%-0.5rem)] min-w-0 items-center gap-1.5 rounded-md pr-2 text-left text-[11px] leading-none text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-worktree-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
    >
      <ChevronRight
        className={cn(
          'size-3 shrink-0 transition-transform motion-reduce:transition-none',
          !row.collapsed && 'rotate-90'
        )}
        aria-hidden
      />
      <span className="min-w-0 truncate">
        {t('sidebar.inactiveWorkspaces.count', '{{count}} inactive', { count: row.count })}
      </span>
    </button>
  )
}

export function renderInactiveWorkspacesVirtualRow(args: {
  readonly row: InactiveWorkspacesRow
  readonly vItem: VirtualItem
  readonly measureVirtualRowElement: (element: HTMLDivElement | null) => void
  readonly onToggle: (toggleKey: string) => void
}): React.JSX.Element {
  const { row, vItem, measureVirtualRowElement, onToggle } = args
  return (
    <div
      key={vItem.key}
      role="presentation"
      data-worktree-virtual-row
      data-worktree-virtual-row-key={String(vItem.key)}
      data-worktree-virtual-row-start={vItem.start}
      data-index={vItem.index}
      ref={measureVirtualRowElement}
      className="absolute left-0 right-0 top-0 py-0.5"
      style={{ transform: getVirtualRowTransform(vItem.start) }}
    >
      <InactiveWorkspacesLine row={row} onToggle={() => onToggle(row.toggleKey)} />
    </div>
  )
}
