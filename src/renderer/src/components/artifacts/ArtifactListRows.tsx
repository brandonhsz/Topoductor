import { VirtualizedList } from '@/components/ui/virtualized-list'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import { ArtifactListRow } from './ArtifactListRow'
import { ARTIFACTS_TABLE_ROW_HEIGHT_PX } from './artifacts-table-layout'
import type { ArtifactCatalogRow, ClaudeArtifactCatalogEntry } from './claude-artifact-catalog'
import { ClaudeArtifactListRow } from './ClaudeArtifactListRow'

/** Window the append-only artifact list inside the collection scroller; below the threshold, keep natural flow. */
export function ArtifactListRows({
  rows,
  deletingSlugs,
  deleteDisabled,
  deletingClaudeKey,
  selectedSlug,
  checkedSlugs,
  scrollElement,
  hasMore,
  selectArtifact,
  toggleChecked,
  deleteArtifact,
  deleteClaudeArtifact
}: {
  rows: readonly ArtifactCatalogRow[]
  /** Rows the running delete has not finished yet; each shows a spinner. */
  deletingSlugs: ReadonlySet<string>
  /** A delete is running, so every row's Delete is disabled until it settles. */
  deleteDisabled: boolean
  deletingClaudeKey: string | null
  selectedSlug: string | null
  checkedSlugs: ReadonlySet<string>
  scrollElement: HTMLDivElement | null
  // Propagate the cursor so rows do not announce loaded count as the total while Load more still exists.
  hasMore: boolean
  selectArtifact: (slug: string) => void
  toggleChecked: (slug: string, range: boolean) => void
  deleteArtifact: (item: ArtifactListItem) => void
  deleteClaudeArtifact: (entry: ClaudeArtifactCatalogEntry) => void
}): React.JSX.Element {
  // Rows are key-deduped and renderRow has no index, so identify the last row by its unique key.
  const lastKey = rows.at(-1)?.key

  // Transform-positioned inserts do not cause layout shifts that scroll anchoring could correct.
  return (
    <VirtualizedList
      rows={rows}
      scrollElement={scrollElement}
      estimateRowHeightPx={ARTIFACTS_TABLE_ROW_HEIGHT_PX}
      announceListPosition
      hasUnloadedRows={hasMore}
      getRowKey={(row) => row.key}
      renderRow={(row) =>
        row.source === 'topo' ? (
          <ArtifactListRow
            key={row.key}
            item={row.item}
            deleting={deletingSlugs.has(row.item.artifact.slug)}
            deleteDisabled={deleteDisabled}
            isSelected={selectedSlug === row.item.artifact.slug}
            checked={checkedSlugs.has(row.item.artifact.slug)}
            selecting={checkedSlugs.size > 0}
            showDivider={row.key !== lastKey}
            selectArtifact={selectArtifact}
            toggleChecked={toggleChecked}
            deleteArtifact={deleteArtifact}
          />
        ) : (
          <ClaudeArtifactListRow
            key={row.key}
            entry={row.entry}
            originLabel={row.originLabel}
            deleting={deletingClaudeKey === row.key}
            showDivider={row.key !== lastKey}
            deleteClaudeArtifact={deleteClaudeArtifact}
          />
        )
      }
    />
  )
}
