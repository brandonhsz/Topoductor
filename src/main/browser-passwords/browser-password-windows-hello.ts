import { focusedFullWindow } from '../window/app-window-registry'
import { loadWindowsSecurityAsync } from '../../shared/secure-storage/windows-security-addon'
import type { BrowserPasswordReauthMethod } from '../../shared/browser/passwords/browser-passwords-types'

// Windows.Security.Credentials.UI enum values.
const AVAILABLE = 0
const DEVICE_NOT_PRESENT = 1
const NOT_CONFIGURED_FOR_USER = 2
const DISABLED_BY_POLICY = 3
const VERIFIED = 0

/** The password only when Windows says this user has no Hello; a busy device or failed check refuses. */
export async function windowsHelloReauthMethod(): Promise<BrowserPasswordReauthMethod> {
  const security = await loadWindowsSecurityAsync()
  if ('error' in security) {
    console.error('[browser-passwords] Windows Hello is unavailable:', security.error)
    return 'windows-hello-unavailable'
  }
  try {
    switch (await security.addon.userConsentAvailabilityAsync()) {
      case AVAILABLE:
        return 'windows-hello'
      case DEVICE_NOT_PRESENT:
      case NOT_CONFIGURED_FOR_USER:
      case DISABLED_BY_POLICY:
        return 'windows-password'
      default:
        return 'windows-hello-unavailable'
    }
  } catch (error) {
    console.error('[browser-passwords] Windows Hello availability check failed:', error)
    return 'windows-hello-unavailable'
  }
}

export async function promptWindowsHello(reason: string): Promise<boolean> {
  const security = await loadWindowsSecurityAsync()
  // Why an owner window: without one the prompt can open behind Topo.
  const owner = focusedFullWindow()?.window
  if ('error' in security || !owner) {
    return false
  }
  const result = await security.addon.requestUserConsentAsync(
    owner.getNativeWindowHandle(),
    `Topo wants to ${reason}.`
  )
  return result === VERIFIED
}
