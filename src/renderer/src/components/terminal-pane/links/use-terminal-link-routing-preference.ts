import { useCallback, useRef } from 'react'
import type { TerminalPaneGroups } from '../controller/terminal-pane-groups'

export function useTerminalLinkRoutingPreference({
  storeActions,
  config,
  settingsRef
}: Pick<TerminalPaneGroups, 'storeActions' | 'config'> & {
  settingsRef: React.RefObject<TerminalPaneGroups['config']['settings']>
}) {
  const { updateSettings } = storeActions
  const { requestLinkRoutingPreference } = config
  const openLinksInAppPreferencePromiseRef = useRef<Promise<boolean> | null>(null)
  const requestOpenLinksInAppPreference = useCallback(
    (url: string): Promise<boolean> | null => {
      if (settingsRef.current?.openLinksInAppPreferencePrompted === true) {
        return null
      }
      if (!settingsRef.current) {
        return null
      }
      if (openLinksInAppPreferencePromiseRef.current) {
        return openLinksInAppPreferencePromiseRef.current
      }
      const preferencePromise = (async () => {
        const openInTopo = await requestLinkRoutingPreference({
          openLinksInAppDefault: settingsRef.current?.openLinksInApp === true,
          url
        })
        await updateSettings({
          openLinksInApp: openInTopo,
          openLinksInAppPreferencePrompted: true
        })
        return openInTopo
      })()
      openLinksInAppPreferencePromiseRef.current = preferencePromise
      void preferencePromise.finally(() => {
        openLinksInAppPreferencePromiseRef.current = null
      })
      return preferencePromise
    },
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- settingsRef keeps the same mount-owned identity.
    [requestLinkRoutingPreference, updateSettings]
  )
  return { requestOpenLinksInAppPreference }
}
