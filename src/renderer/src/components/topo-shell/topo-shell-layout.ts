import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

type TopoShellSettingsState = {
  settings: Pick<GlobalSettings, 'experimentalAppRail'> | null
}

/**
 * The Topo shell layout: one full-width top bar (left controls, command pill, window controls) and the rail's
 * destinations as rows at the top of the workspace list. It is the main window with the app rail off; turning the
 * rail on restores the rail layout unchanged.
 */
export function selectTopoShellTopBarShown(state: TopoShellSettingsState): boolean {
  // Unloaded settings would flash the bar for rail users before their choice arrives.
  return state.settings != null && state.settings.experimentalAppRail !== true && isMainWindow()
}

export function useTopoShellTopBarShown(): boolean {
  return useAppStoreKey('settings', (settings) => selectTopoShellTopBarShown({ settings }))
}
