import type { WebhookCallState } from '@topo-cloud/connector-contract'
import type { DeliveryOrigin } from '../connector/connector-delivery-origins'
import { getDatabase } from '../database/topo-cloud-database'

// How the host settled the trigger delivery, in the run history's words; accepted waits for start.
const SETTLED_STATES: Record<string, WebhookCallState | null> = {
  accepted: null,
  refused: 'refused',
  expired: 'missed',
  lapsed: 'missed',
  unsupported: 'unavailable',
  unknown: 'unverifiable',
  cancelled: null
}

export const webhookCallDeliveryOrigin: DeliveryOrigin = {
  async received(callId) {
    const db = await getDatabase()
    await db.execute({
      sql: `UPDATE webhook_calls SET state = 'delivered' WHERE call_id = ? AND state = 'queued'`,
      args: [callId]
    })
  },
  async settled(callId, settlement, now) {
    const db = await getDatabase()
    const state = SETTLED_STATES[settlement.outcome] ?? null
    const reason = 'reason' in settlement ? settlement.reason : null
    await db.execute(
      state
        ? {
            sql: `UPDATE webhook_calls SET state = ?, reason = ?, settled_at = ?
                  WHERE call_id = ? AND state IN ('queued', 'delivered')`,
            args: [state, reason, now, callId]
          }
        : {
            sql: `UPDATE webhook_calls SET state = 'delivered' WHERE call_id = ? AND state = 'queued'`,
            args: [callId]
          }
    )
  }
}
