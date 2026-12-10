// What made each delivery, told when its machine receives it and when it settles. A new source adds
// its kind here; resolved lazily so the queue and its sources can import each other.
import { webhookCallDeliveryOrigin } from '../webhooks/webhook-call-delivery-origin'
import type { DeliverySettlement } from './connector-delivery-queue'

export type DeliveryOrigin = {
  received?: (originId: string, now: number) => Promise<void>
  settled: (originId: string, settlement: DeliverySettlement, now: number) => Promise<void>
}

export type DeliveryOriginKind = 'webhook_call'

export function deliveryOrigin(kind: string): DeliveryOrigin | null {
  switch (kind) {
    case 'webhook_call':
      return webhookCallDeliveryOrigin
    default:
      return null
  }
}
