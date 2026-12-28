import { BrowserWindow } from 'electron'
import type { KeybindingFileSnapshot } from '../../shared/keybindings/types'
import { refreshGrabShortcutPolicies } from '../browser/guest-lifecycle/input/shortcuts/browser-guest-grab-shortcuts'
import { rebuildAppMenu } from '../menu/register-app-menu'

const broadcastListeners = new Set<() => void>()

/** For main-process readers of the map, which receive no window message. */
export function onKeybindingsBroadcast(listener: () => void): () => void {
  broadcastListeners.add(listener)
  return () => broadcastListeners.delete(listener)
}

export function broadcastKeybindingsChanged(snapshot: KeybindingFileSnapshot): void {
  for (const window of BrowserWindow.getAllWindows()) {
    // A window torn down mid-loop must not keep the others on a stale map.
    try {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('keybindings:changed', snapshot)
      }
    } catch (error) {
      console.error('[keybindings] Failed to send keybindings to a window:', error)
    }
  }
  // Each consumer refreshes on its own, so one failing cannot leave the other stale.
  try {
    refreshGrabShortcutPolicies()
  } catch (error) {
    console.error('[keybindings] Failed to refresh grab shortcut policies:', error)
  }
  for (const listener of broadcastListeners) {
    try {
      listener()
    } catch (error) {
      console.error('[keybindings] A listener failed to refresh:', error)
    }
  }
  try {
    rebuildAppMenu()
  } catch (error) {
    console.error('[keybindings] Failed to rebuild the app menu:', error)
  }
}
