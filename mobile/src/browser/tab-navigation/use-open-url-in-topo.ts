import type { MobileSessionGroups } from '../../session/mobile-session-groups'
import { useMemo } from 'react'

export type OpenUrlInTopo = (url: string, onBusy?: (ready: Promise<boolean>) => void) => void

export type OpenUrlInTopoController = Pick<
  MobileSessionGroups,
  'route' | 'connection' | 'selection' | 'hostFeatures' | 'presentation'
>

/**
 * Opens a link as a browser tab in this workspace, or undefined where only the phone's browser fits.
 * A browser tab needs a connected host known to stream it in this workspace, so the sheet never
 * shows a choice that would refuse. `tappedLink`: Back from the tab returns to where it was tapped.
 */
export function useOpenUrlInTopo(
  controller: OpenUrlInTopoController,
  tappedLink = false
): OpenUrlInTopo | undefined {
  const { handleCreateBrowserRef } = controller.selection
  const canOpen =
    controller.connection.client !== null &&
    controller.presentation.presentedConnState === 'connected' &&
    (!controller.route.isFloatingWorkspaceRoute ||
      controller.hostFeatures.browserHostSupport.floatingWorkspace) &&
    controller.hostFeatures.browserScreencastSupported === true
  return useMemo<OpenUrlInTopo | undefined>(
    () =>
      canOpen
        ? (url, onBusy) => void handleCreateBrowserRef.current?.(url, onBusy, tappedLink)
        : undefined,
    [canOpen, handleCreateBrowserRef, tappedLink]
  )
}
