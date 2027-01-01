import { useCallback } from 'react'
import { readPageComputers } from '../mobile-web-shell/bridge/app-page/page-computers'
import { BRIDGE_HOME_TAB_GRANT } from '../mobile-web-shell/bridge/protocol/bridge-frame-fields'
import { usePageBridgeClientIfPresent } from '../transport/connection/client-context.web'
import { homeTabHref } from './home-tab-href'
import { useRouteHandoff } from './route-handoff.web'

/** Goes back to Home, on this tab where the app can say which. */
export function useOpenHomeTab(): (tab: string) => void {
  const router = useRouteHandoff()
  const client = usePageBridgeClientIfPresent()
  return useCallback(
    (tab) => {
      // A screen beside Home shares its page, so Home needs no word from the app.
      if (readPageComputers() !== null) {
        router.dismissTo('/')
        return
      }
      const held = client?.getShellSession()?.grants.native ?? []
      router.dismissTo(held.includes(BRIDGE_HOME_TAB_GRANT) ? homeTabHref(tab) : '/')
    },
    [client, router]
  )
}
