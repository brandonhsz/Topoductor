import {
  usesCustomNotificationSound,
  type NotificationSoundRequest
} from '../../../../shared/notifications/notification-settings-types'

/** `overrideSoundId` forces a bundled sound when the user's own choice cannot carry the alert. */
export async function playDesktopNotificationSound(
  customSoundId: string | null | undefined,
  customSoundVolume?: number | null,
  overrideSoundId?: NotificationSoundRequest['soundId'] | null
): Promise<boolean> {
  const soundId = overrideSoundId ?? undefined
  if (!soundId && !usesCustomNotificationSound(customSoundId)) {
    return false
  }

  try {
    const request: NotificationSoundRequest = { volume: customSoundVolume ?? undefined }
    if (soundId) {
      request.soundId = soundId
    }
    const result = await window.api.notifications.playSound(request)
    // Why: 'deduped' (burst coalescing) and 'focus-active' (system Focus) are expected — not failures.
    if (!result.played && result.reason !== 'deduped' && result.reason !== 'focus-active') {
      console.warn('Failed to play custom notification sound:', result.reason)
    }
    return result.played
  } catch (err) {
    console.warn('Failed to play custom notification sound:', err)
    return false
  }
}
