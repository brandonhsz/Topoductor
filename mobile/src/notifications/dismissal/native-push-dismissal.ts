import type { TopoPushPayload } from '../payload-identity/push-payload'

export type NativeDismissal = {
  rememberAll(payloads: readonly TopoPushPayload[]): Promise<void>
  wasDismissed(payload: TopoPushPayload & { redactedNotificationId: string }): Promise<boolean>
}
// Android and web use JavaScript storage; iOS requires the native ledger.
export const nativePushDismissal: NativeDismissal | null = null
