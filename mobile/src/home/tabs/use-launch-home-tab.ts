import { useEffect } from 'react'
import { recordHomeTab, takeLaunchHomeTab } from '../../navigation/restore/launch-place-session'
import { HOME_TABS, type HomeTabId } from './home-tabs'

/** Reopens Home on the tab the app was closed on, and records each tab picked after. */
export function useLaunchHomeTab(tab: HomeTabId, selectTab: (next: HomeTabId) => void): void {
  useEffect(() => {
    void takeLaunchHomeTab().then((restored) => {
      const known = HOME_TABS.find((id) => id === restored)
      if (known) {
        selectTab(known)
      }
    })
  }, [selectTab])
  useEffect(() => recordHomeTab(tab), [tab])
}
