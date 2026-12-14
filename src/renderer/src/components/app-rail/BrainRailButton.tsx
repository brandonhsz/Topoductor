import React, { useState } from 'react'
import { Brain } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { BrainConstellationDialog } from '@/components/settings/brain/constellation/BrainConstellationDialog'
import {
  readBrainOverview,
  type BrainOverview
} from '@/components/settings/brain/brain-settings-rpc'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'

async function readLocalBrain(): Promise<BrainOverview | null> {
  try {
    return await readBrainOverview({ kind: 'local' })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return null
  }
}

/** Opens this computer's second brain as a night sky, read fresh on every click. */
export function BrainRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const [sky, setSky] = useState<BrainOverview | null>(null)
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
          pressed={sky !== null}
          tabStop={tabStop}
          onClick={() => void readLocalBrain().then(setSky)}
        />
      </RailItem>
      {sky ? (
        <BrainConstellationDialog
          open
          onOpenChange={(open) => (open ? undefined : setSky(null))}
          pages={sky.pages}
          waiting={sky.inbox.length}
        />
      ) : null}
    </>
  )
}
