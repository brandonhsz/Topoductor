import { getRendererAppPlatform } from './renderer-app-platform'
import { isWebClientLocation } from './web-client-location'

/** Where this client can draw the unread count on its own app icon. */
export function unreadAppIconBadgeTarget(): 'dock' | 'taskbar' | null {
  if (isWebClientLocation()) {
    return null
  }
  const platform = getRendererAppPlatform()
  return platform === 'darwin'
    ? 'dock'
    : platform === 'win32' || platform === 'linux'
      ? 'taskbar'
      : null
}
