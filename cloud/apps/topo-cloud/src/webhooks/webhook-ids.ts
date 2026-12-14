import { randomBytes, randomInt } from 'node:crypto'
import { WEBHOOK_KEY_PREFIX } from '@topo-cloud/connector-contract'

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

function alphanumeric(length: number): string {
  return Array.from({ length }, () => ALPHANUMERIC[randomInt(ALPHANUMERIC.length)]).join('')
}

/** wh_ and 16 letters or digits (WEBHOOK_HOOK_ID_PATTERN). */
export function newHookId(): string {
  return `wh_${alphanumeric(16)}`
}

/** call_ and 20 letters or digits (WEBHOOK_CALL_ID_PATTERN). */
export function newCallId(): string {
  return `call_${alphanumeric(20)}`
}

/** topowh_ and 256 random bits in base64url (WEBHOOK_KEY_PATTERN). */
export function newWebhookKey(): string {
  return `${WEBHOOK_KEY_PREFIX}${randomBytes(32).toString('base64url')}`
}
