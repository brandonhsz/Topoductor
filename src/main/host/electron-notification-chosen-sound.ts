import type { DesktopNotificationSound } from '../runtime/construction/runtime-desktop-surface'
import { NOTIFICATION_PLAY_SOUND_REQUESTED_CHANNEL } from '../../shared/notifications/notification-settings-types'
import { focusedFullWindow } from '../window/app-window-registry'
import { readNotificationAuthorizationStatus } from '../ipc/notifications/notification-authorization-status'
import { windowsAllowsTopoToastSound } from '../notifications/windows-app-notification-setting'

export type ChosenNotificationSound = { silent: boolean; play?: () => void }

const OS_TONE: ChosenNotificationSound = { silent: false }

/**
 * As for agent alerts, macOS and Windows mute the banner and the window plays the chosen sound; a
 * Focus that may silence Topo mutes that sound too. Linux keeps the OS tone for a chosen sound (its
 * per-app and DND muting can't be read); `none` is muted everywhere.
 */
export function resolveChosenNotificationSound(
  sound: DesktopNotificationSound | undefined,
  platform: NodeJS.Platform = process.platform,
  readAuthorization: typeof readNotificationAuthorizationStatus = readNotificationAuthorizationStatus
): ChosenNotificationSound | Promise<ChosenNotificationSound> {
  if (sound?.id === 'none') {
    return { silent: true }
  }
  if (!sound || (platform !== 'darwin' && platform !== 'win32') || sound.id === 'system') {
    return OS_TONE
  }
  if (platform === 'win32') {
    return windowsLetsTopoSound() ? playInTrustedRenderer(sound) : OS_TONE
  }
  // macOS swallows denied or undecided banners; an unreadable status keeps the banner's own tone.
  return readAuthorization().then(
    (authorization) => (authorization === 'authorized' ? playInTrustedRenderer(sound) : OS_TONE),
    () => OS_TONE
  )
}

function windowsLetsTopoSound(): boolean {
  try {
    return windowsAllowsTopoToastSound()
  } catch {
    return false
  }
}

function playInTrustedRenderer(sound: DesktopNotificationSound): ChosenNotificationSound {
  const player = focusedFullWindow()?.window.webContents ?? null
  // A loading or crashed window has no listener, so the OS tone stays rather than nothing.
  if (!player || player.isLoading() || player.isCrashed()) {
    return OS_TONE
  }
  return {
    silent: true,
    play: () =>
      player.send(NOTIFICATION_PLAY_SOUND_REQUESTED_CHANNEL, {
        soundId: sound.id,
        volume: sound.volume
      })
  }
}
