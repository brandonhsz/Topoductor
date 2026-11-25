import { List, Network } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { ToggleGroup, ToggleGroupItem } from '../../../ui/toggle-group'
import type { ServersViewMode } from './use-servers-view-mode'

export function ServersViewToggle({
  mode,
  onModeChange
}: {
  mode: ServersViewMode
  onModeChange: (mode: ServersViewMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="xs"
      value={mode}
      aria-label={t('auto.components.settings.connectionsMap.viewToggle', 'Server view')}
      onValueChange={(value) => {
        if (value === 'list' || value === 'map') {
          onModeChange(value)
        }
      }}
    >
      <ToggleGroupItem value="list" className="gap-1.5">
        <List className="size-3.5" />
        {t('auto.components.settings.connectionsMap.listView', 'List')}
      </ToggleGroupItem>
      <ToggleGroupItem value="map" className="gap-1.5">
        <Network className="size-3.5" />
        {t('auto.components.settings.connectionsMap.mapView', 'Map')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
