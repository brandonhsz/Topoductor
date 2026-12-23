import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { MACHINE_ID } from '../auth/desktop-auth-routes'
import { bindSessionMachine } from '../auth/desktop-sessions'
import { hashToken, newOpaqueToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { bearerToken, HttpError, readJsonBody } from '../http/json-endpoint'
import { ConnectorHostProof, verifyConnectorHostProof } from './connector-host-key-proof'
import { mintConnectorWakeToken } from './connector-wake'

export const CONNECTOR_TOKEN_TTL_MS = 5 * 60_000

/** Who a connector token speaks for; what the connector and webhook routes act as. */
export type ConnectorCaller = { userId: string; machineId: string; hostKeyVerified: boolean }

export async function resolveConnectorToken(
  connectorToken: string,
  now = Date.now()
): Promise<ConnectorCaller | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT c.user_id, c.machine_id, c.host_key_verified FROM connector_tokens c
            JOIN desktop_sessions s ON s.id = c.session_id
            WHERE c.token_hash = ? AND c.expires_at > ? AND s.revoked_at IS NULL`,
      args: [hashToken(connectorToken), now]
    })
  ).rows[0]
  return row
    ? {
        userId: String(row.user_id),
        machineId: String(row.machine_id),
        hostKeyVerified: Number(row.host_key_verified) === 1
      }
    : null
}

/** The machine calling a /v1/connector route, or the 401 that makes it mint a new token once. */
export async function requireConnectorCaller(request: Request): Promise<ConnectorCaller> {
  const token = bearerToken(request)
  const caller = token ? await resolveConnectorToken(token) : null
  if (!caller) {
    throw new HttpError(401, 'invalid_token')
  }
  return caller
}

const ConnectorTokenBody = z.object({
  machineId: MACHINE_ID,
  hostKey: ConnectorHostProof.optional()
})

/** POST /v1/desktop/auth/connector-token, with a wake token while the wake Worker is configured. */
export async function mintConnectorToken(request: Request, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const body = await readJsonBody(request, ConnectorTokenBody)
  if (caller.session.machineId && caller.session.machineId !== body.machineId) {
    throw new HttpError(403, 'machine_mismatch')
  }
  const hostKeyVerified = await verifyConnectorHostProof({
    proof: body.hostKey,
    userId: caller.userId,
    machineId: body.machineId,
    signedInAt: caller.session.signedInAt,
    now
  })
  if (!caller.session.machineId) {
    await bindSessionMachine(caller.session.id, body.machineId)
  }
  const db = await getDatabase()
  const connectorToken = newOpaqueToken('tck')
  const expiresAt = now + CONNECTOR_TOKEN_TTL_MS
  await db.batch(
    [
      { sql: 'DELETE FROM connector_tokens WHERE expires_at <= ?', args: [now] },
      {
        sql: `INSERT INTO connector_tokens (token_hash, user_id, machine_id, session_id,
                host_key_verified, created_at, expires_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          hashToken(connectorToken),
          caller.userId,
          body.machineId,
          caller.session.id,
          hostKeyVerified ? 1 : 0,
          now,
          expiresAt
        ]
      }
    ],
    'write'
  )
  const wakeToken = mintConnectorWakeToken(caller.userId, body.machineId, now)
  return { connectorToken, expiresAt, ...(wakeToken ? { wakeToken } : {}) }
}
