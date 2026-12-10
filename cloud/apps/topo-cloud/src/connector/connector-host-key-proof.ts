import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'

// Must match signConnectorHostProof in src/main/connector-cloud/connector-host-key.ts.
const PROOF_CONTEXT = 'topo-connector-host-proof/v1'
const MAX_CLOCK_SKEW_MS = 5 * 60_000
const NONCE_RETENTION_MS = 2 * MAX_CLOCK_SKEW_MS
// A reset (a new key for a known install) is allowed only this soon after a fresh sign-in.
const RESET_SIGN_IN_WINDOW_MS = 15 * 60_000
export const MAX_HOST_KEYS_PER_ACCOUNT = 50

export const ConnectorHostProof = z
  .object({
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    signedAt: z.number().int().positive(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
    reset: z.literal(true).optional()
  })
  .strict()

export type ConnectorHostProof = z.infer<typeof ConnectorHostProof>

function proofMessage(proof: ConnectorHostProof, userId: string, machineId: string): string {
  return [
    PROOF_CONTEXT,
    userId,
    machineId,
    proof.publicKey,
    String(proof.signedAt),
    proof.nonce,
    proof.reset ? 'reset' : 'mint'
  ].join('\n')
}

export function hasValidProofSignature(
  proof: ConnectorHostProof,
  userId: string,
  machineId: string
): boolean {
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: proof.publicKey },
      format: 'jwk'
    })
    return verify(
      null,
      Buffer.from(proofMessage(proof, userId, machineId)),
      key,
      Buffer.from(proof.signature, 'base64url')
    )
  } catch {
    return false
  }
}

async function registeredHostKey(userId: string, machineId: string): Promise<string | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT public_key FROM connector_host_keys WHERE user_id = ? AND machine_id = ?',
      args: [userId, machineId]
    })
  ).rows[0]
  return row ? String(row.public_key) : null
}

async function spendNonce(nonce: string, now: number): Promise<boolean> {
  const db = await getDatabase()
  await db.execute({
    sql: 'DELETE FROM connector_host_proof_nonces WHERE seen_at < ?',
    args: [now - NONCE_RETENTION_MS]
  })
  const inserted = await db.execute({
    sql: 'INSERT INTO connector_host_proof_nonces (nonce, seen_at) VALUES (?, ?) ON CONFLICT DO NOTHING',
    args: [nonce, now]
  })
  return inserted.rowsAffected === 1
}

async function storeHostKey(
  userId: string,
  machineId: string,
  publicKey: string,
  now: number
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO connector_host_keys (user_id, machine_id, public_key, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id, machine_id) DO UPDATE SET public_key = excluded.public_key,
            updated_at = excluded.updated_at`,
    args: [userId, machineId, publicKey, now, now]
  })
}

async function hostKeyCount(userId: string): Promise<number> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM connector_host_keys WHERE user_id = ?',
      args: [userId]
    })
  ).rows[0]
  return Number(row?.n ?? 0)
}

/**
 * Whether this mint comes from the machine holding the install's key. The first proof for an
 * install registers its key; a different key later needs `reset` right after a fresh sign-in.
 * Returns false when no proof was sent and the install has no key yet.
 */
export async function verifyConnectorHostProof(input: {
  proof: ConnectorHostProof | undefined
  userId: string
  machineId: string
  signedInAt: number
  now?: number
}): Promise<boolean> {
  const now = input.now ?? Date.now()
  const registered = await registeredHostKey(input.userId, input.machineId)
  const { proof } = input
  if (!proof) {
    if (registered) {
      throw new HttpError(403, 'host_proof_required')
    }
    return false
  }
  if (!hasValidProofSignature(proof, input.userId, input.machineId)) {
    throw new HttpError(403, 'host_proof_invalid')
  }
  if (Math.abs(now - proof.signedAt) > MAX_CLOCK_SKEW_MS) {
    throw new HttpError(403, 'host_proof_stale', { serverTime: now })
  }
  if (!(await spendNonce(proof.nonce, now))) {
    throw new HttpError(403, 'host_proof_replayed')
  }
  if (registered === proof.publicKey) {
    return true
  }
  if (registered) {
    if (!proof.reset) {
      throw new HttpError(403, 'host_key_mismatch')
    }
    if (now - input.signedInAt > RESET_SIGN_IN_WINDOW_MS) {
      throw new HttpError(403, 'recent_sign_in_required')
    }
  } else if ((await hostKeyCount(input.userId)) >= MAX_HOST_KEYS_PER_ACCOUNT) {
    throw new HttpError(403, 'host_key_limit', {
      message: `This account already has ${MAX_HOST_KEYS_PER_ACCOUNT} computers with connectors.`
    })
  }
  await storeHostKey(input.userId, input.machineId, proof.publicKey, now)
  return true
}
