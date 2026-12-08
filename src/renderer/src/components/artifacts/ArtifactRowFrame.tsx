import { Fragment, useState } from 'react'
import { Copy, ExternalLink, Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isPortaledRowMenuClick } from '@/lib/list-interaction/list-row-interaction'
import { copyArtifactLink, openArtifactInBrowser } from './artifact-link-actions'
import {
  ARTIFACTS_TABLE_GRID_CLASS,
  ARTIFACTS_TABLE_WIDE_ONLY_CLASS
} from './artifacts-table-layout'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_ROW_DIVIDER_CLASS,
  LIST_TABLE_ROW_SELECTED_CLASS
} from '@/lib/list-interaction/list-table-layout'

export type ArtifactRowAction = {
  key: string
  label: string
  icon: LucideIcon
  onSelect: () => void
  /** Rendered after a separator, styled as destructive. */
  destructive?: boolean
  disabled?: boolean
}

// Why: the row dropdown and the row context menu must offer the same actions; one source keeps them from drifting.
/** Copy, open and delete for any artifact that lives at a URL. */
export function artifactLinkRowActions(
  url: string,
  deleteDisabled: boolean,
  onDelete: () => void,
  t: Translate = translate
): readonly ArtifactRowAction[] {
  return [
    {
      key: 'copy',
      label: t('auto.components.artifacts.copyLink', 'Copy link'),
      icon: Copy,
      onSelect: () => void copyArtifactLink(url)
    },
    {
      key: 'open',
      label: t('auto.components.artifacts.openInBrowser', 'Open in browser'),
      icon: ExternalLink,
      onSelect: () => openArtifactInBrowser(url)
    },
    {
      key: 'delete',
      label: t('auto.components.artifacts.ArtifactsPage.deleteArtifact', 'Delete artifact'),
      icon: Trash2,
      onSelect: onDelete,
      destructive: true,
      disabled: deleteDisabled
    }
  ]
}

/** A table row with the same actions in its dropdown and its context menu. */
export function ArtifactRowFrame({
  actions,
  deleting,
  isSelected,
  highlighted,
  showDivider,
  onRowClick,
  children
}: {
  actions: readonly ArtifactRowAction[]
  /** This row is being deleted: its actions button shows a spinner until the row is removed. */
  deleting: boolean
  isSelected: boolean
  /** Selected or checked: the row takes the selection wash. */
  highlighted: boolean
  showDivider: boolean
  /** Clicks on the row itself; portaled menu clicks never reach it. */
  onRowClick: (event: React.MouseEvent<HTMLDivElement>) => void
  /** The cells before the actions column; told whether focus is inside the row. */
  children: (focusWithin: boolean) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  // Why: a row checkbox joins the tab order only while shown from the keyboard.
  const [focusWithin, setFocusWithin] = useState(false)
  // Why scroll-mt-12 on each row control: they take focus, not the row, so the row's scroll-mt-8 never
  // applies. 12 clears the sticky h-8 header plus the row's top padding, so the focused control's row stays in view.
  return (
    // Non-modal, so scrolling is never blocked: windowing unmounting an open menu mid-scroll reads as dismissal.
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {/* Not itself a button: the checkbox, the name and the actions menu are sibling controls,
            so none is nested in another; a click anywhere on the row still opens it. */}
        <div
          data-current={isSelected ? 'true' : undefined}
          // React bubbles focus out of the portaled row menus too; only the row's own DOM counts.
          onFocus={(event) => {
            if (event.currentTarget.contains(event.target)) {
              setFocusWithin(true)
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.target)) {
              return
            }
            const next = event.relatedTarget
            if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
              setFocusWithin(false)
            }
          }}
          onMouseDown={(event) => {
            // Shift-click extends the check range; keep it from also selecting row text.
            if (event.shiftKey) {
              event.preventDefault()
            }
          }}
          onClick={(event) => {
            if (isPortaledRowMenuClick(event)) {
              return
            }
            onRowClick(event)
          }}
          className={cn(
            ARTIFACTS_TABLE_GRID_CLASS,
            LIST_TABLE_ROW_CLASS,
            showDivider && LIST_TABLE_ROW_DIVIDER_CLASS,
            highlighted && LIST_TABLE_ROW_SELECTED_CLASS
          )}
        >
          {children(focusWithin)}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-toolbar"
                className="scroll-mt-12 justify-self-end"
                aria-label={t('auto.components.artifacts.actions', 'Artifact actions')}
                aria-busy={deleting || undefined}
                onClick={(event) => event.stopPropagation()}
              >
                {deleting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <MoreHorizontal className="size-4" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {actions.map(({ key, label, icon: Icon, onSelect, destructive, disabled }) => (
                <Fragment key={key}>
                  {destructive ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem
                    variant={destructive ? 'destructive' : 'default'}
                    disabled={disabled}
                    onSelect={onSelect}
                  >
                    <Icon className="size-3.5" />
                    {label}
                  </DropdownMenuItem>
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        {actions.map(({ key, label, icon: Icon, onSelect, destructive, disabled }) => (
          <Fragment key={key}>
            {destructive ? <ContextMenuSeparator /> : null}
            <ContextMenuItem
              variant={destructive ? 'destructive' : 'default'}
              disabled={disabled}
              onSelect={onSelect}
            >
              <Icon className="size-3.5" />
              {label}
            </ContextMenuItem>
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** A non-name cell; Type, Size and Expires drop out on narrow pages. */
export function ArtifactRowCell({
  label,
  wideOnly = false,
  children
}: {
  label: string
  wideOnly?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'min-w-0 truncate text-muted-foreground',
        wideOnly && ARTIFACTS_TABLE_WIDE_ONLY_CLASS
      )}
      title={label || undefined}
    >
      {children ?? label}
    </span>
  )
}
