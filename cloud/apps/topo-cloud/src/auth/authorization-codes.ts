import { getDatabase } from '../database/topo-cloud-database'
import { base64UrlSha256, hashToken, newOpaqueToken } from './opaque-tokens'

const LOOPBACK_CODE_TTL_MS = 60_000
// A pasted code needs a person to copy it, so it lives as long as the desktop's own wait allows.
const PASTED_CODE_TTL_MS = 5 * 60_000

export type AuthorizationGrant = {
  userId: string
  orgId: string
  clientId: string
  redirectUri: string
  codeChallenge: string
  nonce: string
  state: string
  localProfileId: string
  scope: string
  machineLabel?: string | null
  machinePlatform?: string | null
}

export async function issueAuthorizationCode(
  grant: AuthorizationGrant,
  options: { pasted: boolean },
  now = Date.now()
): Promise<string> {
  const db = await getDatabase()
  const code = newOpaqueToken('tcc')
  await db.execute({
    sql: `INSERT INTO authorization_codes (code_hash, user_id, org_id, client_id, redirect_uri,
            code_challenge, nonce, state, local_profile_id, scope, machine_label, machine_platform,
            created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      hashToken(code),
      grant.userId,
      grant.orgId,
      grant.clientId,
      grant.redirectUri,
      grant.codeChallenge,
      grant.nonce,
      grant.state,
      grant.localProfileId,
      grant.scope,
      grant.machineLabel ?? null,
      grant.machinePlatform ?? null,
      now,
      now + (options.pasted ? PASTED_CODE_TTL_MS : LOOPBACK_CODE_TTL_MS)
    ]
  })
  return code
}

export type CodeRedemption = {
  code: string
  codeVerifier: string
  nonce: string
  redirectUri: string
  state: string
  localProfileId: string
}

/** Spends the code once; any mismatch or a second use returns null. */
export async function redeemAuthorizationCode(
  redemption: CodeRedemption,
  now = Date.now()
): Promise<AuthorizationGrant | null> {
  const db = await getDatabase()
  const codeHash = hashToken(redemption.code)
  const spent = await db.execute({
    sql: `UPDATE authorization_codes SET consumed_at = ?
          WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?
          RETURNING *`,
    args: [now, codeHash, now]
  })
  const row = spent.rows[0]
  if (!row) {
    return null
  }
  const grant: AuthorizationGrant = {
    userId: String(row.user_id),
    orgId: String(row.org_id),
    clientId: String(row.client_id),
    redirectUri: String(row.redirect_uri),
    codeChallenge: String(row.code_challenge),
    nonce: String(row.nonce),
    state: String(row.state),
    localProfileId: String(row.local_profile_id),
    scope: String(row.scope),
    machineLabel: typeof row.machine_label === 'string' ? row.machine_label : null,
    machinePlatform: typeof row.machine_platform === 'string' ? row.machine_platform : null
  }
  const matches =
    base64UrlSha256(redemption.codeVerifier) === grant.codeChallenge &&
    redemption.redirectUri === grant.redirectUri &&
    redemption.nonce === grant.nonce &&
    redemption.state === grant.state &&
    redemption.localProfileId === grant.localProfileId
  return matches ? grant : null
}
