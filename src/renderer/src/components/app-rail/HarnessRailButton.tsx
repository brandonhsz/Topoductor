import React from 'react'
import { Workflow } from 'lucide-react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { navigateFromRail } from './app-rail-navigation'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'

/** Opens Workflows (the Harness page). */
export function HarnessRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const active = useAppStoreKey('activeView', (view) => view === 'harness')
  const label = t('auto.components.sidebar.SidebarNav.harness', 'Workflows')
  return (
    <RailItem tooltip={label}>
      <AppRailButton
        itemId="harness"
        icon={
          <Workflow
            size={APP_RAIL_ICON_SIZE}
            strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
            aria-hidden
          />
        }
        label={label}
        active={active}
        tabStop={tabStop}
        onClick={() => navigateFromRail(() => appStoreActions.openHarnessPage())}
      />
    </RailItem>
  )
}
