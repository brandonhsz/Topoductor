import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/utils'
import { clampArtifactListSearchQuery } from './artifact-list-search'
import {
  filterArtifactCatalogRows,
  mergeArtifactCatalogRows,
  useClaudeArtifactOriginLabels,
  type ArtifactCatalogSource,
  type ClaudeArtifactCatalogEntry
} from './claude-artifact-catalog'
import { ArtifactListRows } from './ArtifactListRows'
import { ArtifactListTableHeader } from './ArtifactListTableHeader'
import { ArtifactListToolbar } from './ArtifactListToolbar'
import { LIST_TABLE_CONTAINER_CLASS } from '@/lib/list-table-layout'

const ignoreClaudeDelete = (): void => {}
const NO_CLAUDE_ENTRIES: readonly ClaudeArtifactCatalogEntry[] = []

export type ArtifactCollectionClaude = {
  /** Newest first, as the hosts list them. */
  entries: readonly ClaudeArtifactCatalogEntry[]
  deletingKey: string | null
  deleteClaudeArtifact: (entry: ClaudeArtifactCatalogEntry) => void
}

export function ArtifactCollection({
  artifacts,
  deletingId,
  selectedSlug,
  selectArtifact,
  deleteArtifact,
  hasMore,
  loadingMore,
  loadMore,
  onRefresh,
  isRefreshing,
  claude
}: {
  artifacts: readonly ArtifactListItem[]
  deletingId: string | null
  selectedSlug: string | null
  selectArtifact: (slug: string) => void
  deleteArtifact: (item: ArtifactListItem) => void
  hasMore: boolean
  loadingMore: boolean
  loadMore: () => void
  onRefresh: () => void
  isRefreshing: boolean
  /** Claude artifacts listed beside Topo's; omitted lists only Topo's. */
  claude?: ArtifactCollectionClaude
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  // Clamp before state/filtering so multi-MB pastes cannot reach either.
  const onQueryChange = (next: string): void => setQuery(clampArtifactListSearchQuery(next))
  const [source, setSource] = useState<ArtifactCatalogSource>('all')
  const claudeEntries = claude?.entries ?? NO_CLAUDE_ENTRIES
  const originLabels = useClaudeArtifactOriginLabels(claudeEntries)
  const rows = useMemo(
    () => mergeArtifactCatalogRows(artifacts, claudeEntries, originLabels),
    [artifacts, claudeEntries, originLabels]
  )
  const matches = useMemo(
    () => filterArtifactCatalogRows(rows, source, query, t),
    [rows, source, query, t]
  )
  // Why: state, not a ref — the windowed rows need the scroller on their own mount pass.
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-4 md:px-5">
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <ArtifactListToolbar
          query={query}
          onQueryChange={onQueryChange}
          onRefresh={onRefresh}
          isRefreshing={isRefreshing}
          {...(claude ? { source, onSourceChange: setSource } : {})}
        />
        <div
          ref={setScrollElement}
          className={cn('scrollbar-sleek min-h-0 flex-1 overflow-auto', LIST_TABLE_CONTAINER_CLASS)}
        >
          <ArtifactListTableHeader claudeOnly={source === 'claude'} />
          {/* Avoid w-fit row bands: they extend hover/selection washes to scroll width beyond the viewport. */}
          {matches.length > 0 ? (
            <ArtifactListRows
              rows={matches}
              deletingId={deletingId}
              deletingClaudeKey={claude?.deletingKey ?? null}
              selectedSlug={selectedSlug}
              scrollElement={scrollElement}
              hasMore={hasMore}
              selectArtifact={selectArtifact}
              deleteArtifact={deleteArtifact}
              deleteClaudeArtifact={claude?.deleteClaudeArtifact ?? ignoreClaudeDelete}
            />
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {t('auto.components.artifacts.ArtifactCollection.noMatches', 'No matches')}
            </p>
          )}
          {hasMore ? (
            <div className="border-t border-border/50 p-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full"
                disabled={loadingMore}
                onClick={loadMore}
              >
                {loadingMore ? <Loader2 className="animate-spin" /> : null}
                {t('auto.components.artifacts.ArtifactCollection.loadMore', 'Load more')}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
