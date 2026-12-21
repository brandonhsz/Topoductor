import { loadWindowsNativeRegistry } from '../windows/windows-native-registry'
import { getWindowsNotificationAppUserModelId } from './windows-notification-app-user-model-id'

const CURRENT_VERSION_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion'

/** True when Windows Settings lets Topo post toasts with sound. Windows writes these values only
 *  once the owner changes a switch, so an absent one means on; throws when they can't be read. */
export function windowsAllowsTopoToastSound(): boolean {
  const { HK, getRegistryKey } = loadWindowsNativeRegistry()
  const allApps = getRegistryKey(HK.CU, `${CURRENT_VERSION_KEY}\\PushNotifications`)
  const topo = getRegistryKey(
    HK.CU,
    `${CURRENT_VERSION_KEY}\\Notifications\\Settings\\${getWindowsNotificationAppUserModelId()}`
  )
  return (
    allApps?.ToastEnabled?.value !== 0 &&
    topo?.Enabled?.value !== 0 &&
    topo?.SoundFile?.value !== ''
  )
}
