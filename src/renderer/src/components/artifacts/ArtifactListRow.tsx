import { useNowSnapshot } from '@/lib/window-activity/use-now'
import { File, FileText, Image as ImageIcon } from 'lucide-react'
import type { ArtifactListItem } from '#shared/artifacts/artifacts'
import { formatBytesOneDecimal } from '#shared/text/format-bytes'
import { Checkbox } from '@/components/ui/checkbox'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getSelectionIntent } from '@/lib/list-interaction/list-multi-selection'
import {
  artifactName,
  artifactTypeLabel,
  formatArtifactExpiryCompact,
  formatArtifactUpdatedCompact
} from './artifact-display-labels'
import { ArtifactRowCell, ArtifactRowFrame, artifactLinkRowActions } from './ArtifactRowFrame'

export function ArtifactListRow({
  item,
  deleting,
  deleteDisabled,
  isSelected,
  checked,
  selecting,
  showDivider,
  selectArtifact,
  toggleChecked,
  deleteArtifact
}: {
  item: ArtifactListItem
  /** This row is being deleted: its actions button shows a spinner until the row is removed. */
  deleting: boolean
  deleteDisabled: boolean
  isSelected: boolean
  /** Checked for a bulk action; separate from `isSelected`, the row open in the drawer. */
  checked: boolean
  /** Any row is checked, so checkboxes replace type icons on every row. */
  selecting: boolean
  /** Omit only the final divider; the next Load more block or table border supplies that edge. */
  showDivider: boolean
  selectArtifact: (slug: string) => void
  toggleChecked: (slug: string, range: boolean) => void
  deleteArtifact: (item: ArtifactListItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const name = artifactName(item)
  const typeLabel = artifactTypeLabel(item, t)
  const contentType = item.artifact.sourceContentType
  const TypeIcon =
    contentType === 'text/html' ? FileText : contentType.startsWith('image/') ? ImageIcon : File
  // Why: relative labels must tick while the page stays open, as RelativeTimeLabel does.
  const updatedLabel = useNowSnapshot(60_000, () =>
    formatArtifactUpdatedCompact(item.artifact.updatedAt, t, intlLocale)
  )
  const expiryLabel = useNowSnapshot(60_000, () =>
    formatArtifactExpiryCompact(item.artifact.expiresAt, t, intlLocale)
  )
  const sizeLabel = formatBytesOneDecimal(item.artifact.byteSize)
  const rowActions = artifactLinkRowActions(
    item.shareUrl,
    deleteDisabled,
    () => deleteArtifact(item),
    t
  )

  return (
    <ArtifactRowFrame
      actions={rowActions}
      deleting={deleting}
      isSelected={isSelected}
      highlighted={isSelected || checked}
      showDivider={showDivider}
      onRowClick={(event) => {
        const intent = getSelectionIntent(event, navigator.userAgent.includes('Mac'))
        if (intent !== 'replace') {
          toggleChecked(item.artifact.slug, intent === 'range')
          return
        }
        selectArtifact(item.artifact.slug)
      }}
    >
      {(focusWithin) => (
        <>
          <div className="flex min-w-0 items-center gap-2">
            {/* The checkbox swaps in over the type icon, so checking never shifts the Name column. */}
            <span className="relative flex size-4 shrink-0 items-center justify-center">
              <TypeIcon
                aria-hidden="true"
                className={cn(
                  'size-4 text-muted-foreground',
                  selecting
                    ? 'invisible'
                    : 'group-hover/list-table-row:invisible group-focus-within/list-table-row:invisible'
                )}
              />
              <span
                className={cn(
                  'absolute inset-0 flex items-center justify-center',
                  // Hidden, it takes no pointer or touch hits, so a tap there opens the row instead.
                  !selecting &&
                    'pointer-events-none opacity-0 group-hover/list-table-row:pointer-events-auto group-hover/list-table-row:opacity-100 group-focus-within/list-table-row:pointer-events-auto group-focus-within/list-table-row:opacity-100'
                )}
              >
                <Checkbox
                  checked={checked}
                  tabIndex={selecting || focusWithin ? undefined : -1}
                  className="scroll-mt-12"
                  aria-label={t(
                    'auto.components.artifacts.ArtifactListRow.select',
                    'Select {{name}}',
                    { name }
                  )}
                  onClick={(event) => {
                    event.stopPropagation()
                    event.preventDefault()
                    toggleChecked(item.artifact.slug, event.shiftKey)
                  }}
                />
              </span>
            </span>
            {/* The keyboard path to open the row: Enter/Space click it and the click reaches the row. */}
            <button
              type="button"
              className="min-w-0 scroll-mt-12 truncate rounded-sm text-left font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              title={name}
            >
              {name}
            </button>
          </div>
          <ArtifactRowCell label={typeLabel} wideOnly />
          <ArtifactRowCell label={sizeLabel} wideOnly />
          <ArtifactRowCell label={updatedLabel} />
          <ArtifactRowCell label={expiryLabel} wideOnly />
        </>
      )}
    </ArtifactRowFrame>
  )
}
