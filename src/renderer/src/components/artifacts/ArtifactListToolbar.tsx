import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/utils'
import { ArtifactListSearchField } from './ArtifactListSearchField'
import type { ArtifactCatalogSource } from './claude-artifact-catalog'

export function ArtifactListToolbar({
  query,
  onQueryChange,
  onRefresh,
  isRefreshing,
  source,
  onSourceChange
}: {
  query: string
  onQueryChange: (query: string) => void
  onRefresh: () => void
  isRefreshing: boolean
  /** Omitted when only Topo artifacts can be listed. */
  source?: ArtifactCatalogSource
  onSourceChange?: (source: ArtifactCatalogSource) => void
}): React.JSX.Element {
  const t = useTranslate()
  const sourceOptions: { value: ArtifactCatalogSource; label: string }[] = [
    { value: 'all', label: t('auto.components.artifacts.source.all', 'All') },
    { value: 'topo', label: t('auto.components.artifacts.source.topo', 'Topo') },
    { value: 'claude', label: t('auto.components.artifacts.source.claude', 'Claude') }
  ]
  return (
    <div className="flex shrink-0 items-center gap-2">
      <ArtifactListSearchField
        query={query}
        className="w-56"
        onQueryChange={onQueryChange}
        onClear={() => onQueryChange('')}
      />
      {source && onSourceChange ? (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={source}
          aria-label={t('auto.components.artifacts.source.label', 'Origin')}
          onValueChange={(value) => {
            const picked = sourceOptions.find((option) => option.value === value)
            if (picked) {
              onSourceChange(picked.value)
            }
          }}
        >
          {sourceOptions.map((option) => (
            <ToggleGroupItem key={option.value} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
            onClick={onRefresh}
            disabled={isRefreshing}
            className="shrink-0 border border-border bg-background shadow-none hover:bg-muted/50"
          >
            <RefreshCw className={cn('size-4', isRefreshing && 'animate-spin')} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
