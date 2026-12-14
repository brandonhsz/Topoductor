import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import type { ArtifactCatalogSource } from './claude-artifact-catalog'

/** Topo's own artifacts, Claude's, or both; shown only when Claude artifacts can be listed. */
export function ArtifactSourceToggle({
  source,
  onSourceChange
}: {
  source: ArtifactCatalogSource
  onSourceChange: (source: ArtifactCatalogSource) => void
}): React.JSX.Element {
  const t = useTranslate()
  const sourceOptions: { value: ArtifactCatalogSource; label: string }[] = [
    { value: 'all', label: t('auto.components.artifacts.source.all', 'All') },
    { value: 'topo', label: t('auto.components.artifacts.source.topo', 'Topo') },
    { value: 'claude', label: t('auto.components.artifacts.source.claude', 'Claude') }
  ]
  return (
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
  )
}
