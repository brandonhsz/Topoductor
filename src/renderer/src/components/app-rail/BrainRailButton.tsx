import React from 'react'
import { Brain } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useLocalBrainSky } from '@/components/topo-shell/use-local-brain-sky'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'

/** Opens this computer's second brain as a night sky, read fresh on every click. */
export function BrainRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const sky = useLocalBrainSky()
  const label = t('settings.brain.title', 'Second Brain')
  return (
    <>
      <RailItem tooltip={label}>
        <AppRailButton
          itemId="brain"
          icon={
            <Brain size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
          }
          label={label}
          pressed={sky.open}
          tabStop={tabStop}
          onClick={sky.show}
        />
      </RailItem>
      {sky.dialog}
    </>
  )
}
