import type { NotificationDispatchRequest } from '../../shared/notifications/notification-settings-types'
import { isAgentNeedsInputAlert } from '../../shared/notifications/mobile-push-alert'
import {
  notificationSlotKey,
  reserveNotificationCooldown
} from '#shared/notifications/notification-burst-cooldown'

/** Unkeyed worktree events collapse across sources, but a pane waiting for input yields only to its own alerts. */
export function createDesktopNotificationCooldown(
  workspaceKeyFor: (request: NotificationDispatchRequest) => string,
  now: () => number
): (request: NotificationDispatchRequest) => boolean {
  const recent = new Map<string, number>()
  return (request) => {
    const at = now()
    const workspaceKey = workspaceKeyFor(request)
    if (request.attentionKey || !request.paneKey) {
      return reserveNotificationCooldown(recent, workspaceKey, at)
    }
    const paneKey = notificationSlotKey(workspaceKey, request.paneKey)
    const needsInput = isAgentNeedsInputAlert(request.source, request.agentState)
    if (!reserveNotificationCooldown(recent, needsInput ? paneKey : workspaceKey, at)) {
      return false
    }
    // Restart both windows so this pane's bell cannot repeat the alert.
    for (const key of [workspaceKey, paneKey]) {
      recent.delete(key)
      recent.set(key, at)
    }
    return true
  }
}
