import { randomInt } from 'node:crypto'
import type { Row } from '@libsql/client'
import { z } from 'zod'
import { issueAuthorizationCode } from '../auth/authorization-codes'
import { MACHINE_PLATFORM, PKCE_CHALLENGE } from '../auth/authorize-request'
import { isKnownDesktopClient, SERVER_SIGN_IN_CODE_PAGE_PATH } from '../auth/desktop-clients'
import { hashToken, newOpaqueToken, newRecordId } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'

export const SERVER_SIGN_IN_APPROVAL_PATH = '/server-sign-in'
const REQUEST_TTL_SECONDS = 10 * 60
const POLL_INTERVAL_SECONDS = 5
// No 0/O or 1/I, so the code reads the same in a terminal and on the page.
const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const RequestBody = z
  .object({
    clientId: z.string().min(1).max(128),
    codeChallenge: PKCE_CHALLENGE,
    codeChallengeMethod: z.literal('S256'),
    state: z.string().min(1).max(512),
    nonce: z.string().min(1).max(512),
    scope: z.string().max(512),
    machineLabel: z.string().min(1).max(256),
    machinePlatform: MACHINE_PLATFORM,
    localProfileId: z.string().min(1).max(256),
    previousUserId: z.string().max(128).optional(),
    previousEmail: z.string().max(320).optional(),
    linkOwnerUserIds: z.array(z.string().max(128)).max(8).optional(),
    linkedBotNames: z.array(z.string().max(128)).max(5).optional()
  })
  .strict()

const ClaimBody = z.object({
  requestId: z.string().min(1).max(128),
  claimToken: z.string().min(1).max(4096)
})

export type ServerSignInMoveContext = {
  previousEmail?: string
  linkedBotNames?: string[]
}

export type ServerSignInRequestView = {
  id: string
  userCode: string
  machineLabel: string
  machinePlatform: string
  status: string
  expiresAt: number
  move: ServerSignInMoveContext | null
}

function newUserCode(): string {
  const characters = Array.from({ length: 8 }, () => USER_CODE_ALPHABET[randomInt(32)])
  return `${characters.slice(0, 4).join('')}-${characters.slice(4).join('')}`
}

function readMove(raw: unknown): ServerSignInMoveContext | null {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    const parsed = z
      .object({
        previousEmail: z.string().optional(),
        linkedBotNames: z.array(z.string()).optional()
      })
      .safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function toView(row: Row): ServerSignInRequestView {
  return {
    id: String(row.id),
    userCode: String(row.user_code),
    machineLabel: String(row.machine_label),
    machinePlatform: String(row.machine_platform),
    status: String(row.status),
    expiresAt: Number(row.expires_at),
    move: readMove(row.move_context)
  }
}

/** POST /v1/server-sign-in/requests: a headless host asks to be approved in a browser. */
export async function startServerSignInRequest(request: Request, now = Date.now()) {
  const body = await readJsonBody(request, RequestBody)
  if (!isKnownDesktopClient(body.clientId)) {
    throw new HttpError(400, 'unauthorized_client')
  }
  const db = await getDatabase()
  const requestId = newRecordId('ssr')
  const claimToken = newOpaqueToken('tcs')
  const move =
    body.previousEmail || body.linkedBotNames?.length
      ? JSON.stringify({ previousEmail: body.previousEmail, linkedBotNames: body.linkedBotNames })
      : null
  await db.execute({ sql: 'DELETE FROM server_sign_in_requests WHERE expires_at < ?', args: [now] })
  for (let attempt = 0; ; attempt++) {
    const userCode = newUserCode()
    try {
      await db.execute({
        sql: `INSERT INTO server_sign_in_requests (id, claim_token_hash, user_code, client_id,
                code_challenge, state, nonce, scope, machine_label, machine_platform,
                local_profile_id, move_context, status, interval_seconds, created_at, expires_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        args: [
          requestId,
          hashToken(claimToken),
          userCode,
          body.clientId,
          body.codeChallenge,
          body.state,
          body.nonce,
          body.scope,
          body.machineLabel,
          body.machinePlatform,
          body.localProfileId,
          move,
          POLL_INTERVAL_SECONDS,
          now,
          now + REQUEST_TTL_SECONDS * 1000
        ]
      })
      const verificationUrl = new URL(SERVER_SIGN_IN_APPROVAL_PATH, publicOrigin(request))
      verificationUrl.searchParams.set('user_code', userCode)
      return {
        requestId,
        claimToken,
        userCode,
        verificationUrl: verificationUrl.toString(),
        intervalSeconds: POLL_INTERVAL_SECONDS,
        expiresInSeconds: REQUEST_TTL_SECONDS
      }
    } catch (error) {
      if (attempt >= 3) {
        throw error
      }
    }
  }
}

async function claimedRequest(request: Request): Promise<Row> {
  const body = await readJsonBody(request, ClaimBody)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM server_sign_in_requests WHERE id = ? AND claim_token_hash = ?',
      args: [body.requestId, hashToken(body.claimToken)]
    })
  ).rows[0]
  if (!row) {
    throw new HttpError(404, 'not_found')
  }
  return row
}

/** POST /v1/server-sign-in/requests/poll. The code is made here, so it never sits in the database. */
export async function pollServerSignInRequest(request: Request, now = Date.now()) {
  const row = await claimedRequest(request)
  const db = await getDatabase()
  const status = String(row.status)
  if (Number(row.expires_at) <= now || status === 'closed' || status === 'claimed') {
    return { status: 'expired' }
  }
  if (status === 'denied') {
    return { status: 'denied' }
  }
  const interval = Number(row.interval_seconds)
  const lastPolledAt = row.last_polled_at === null ? null : Number(row.last_polled_at)
  // A second of slack for timers that fire a little early.
  if (lastPolledAt !== null && now - lastPolledAt < (interval - 1) * 1000) {
    await db.execute({
      sql: 'UPDATE server_sign_in_requests SET interval_seconds = ?, last_polled_at = ? WHERE id = ?',
      args: [interval + 5, now, String(row.id)]
    })
    return { status: 'slow_down', intervalSeconds: interval + 5 }
  }
  if (status !== 'approved') {
    await db.execute({
      sql: 'UPDATE server_sign_in_requests SET last_polled_at = ? WHERE id = ?',
      args: [now, String(row.id)]
    })
    return { status: 'pending' }
  }
  const claimed = await db.execute({
    sql: `UPDATE server_sign_in_requests SET status = 'claimed', last_polled_at = ?
          WHERE id = ? AND status = 'approved'`,
    args: [now, String(row.id)]
  })
  if (claimed.rowsAffected !== 1) {
    return { status: 'expired' }
  }
  const redirectUri = `${publicOrigin(request)}${SERVER_SIGN_IN_CODE_PAGE_PATH}`
  const code = await issueAuthorizationCode(
    {
      userId: String(row.approved_user_id),
      orgId: String(row.approved_org_id),
      clientId: String(row.client_id),
      redirectUri,
      codeChallenge: String(row.code_challenge),
      nonce: String(row.nonce),
      state: String(row.state),
      localProfileId: String(row.local_profile_id),
      scope: String(row.scope),
      machineLabel: String(row.machine_label),
      machinePlatform: String(row.machine_platform)
    },
    { pasted: false },
    now
  )
  return { status: 'approved', code, redirectUri }
}

/** POST /v1/server-sign-in/requests/close: the host gave up, so the page stops offering approval. */
export async function closeServerSignInRequest(request: Request) {
  const row = await claimedRequest(request)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE server_sign_in_requests SET status = 'closed'
          WHERE id = ? AND status IN ('pending', 'approved')`,
    args: [String(row.id)]
  })
  return { ok: true }
}

export function normalizeUserCode(raw: string): string | null {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return compact.length === 8 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : null
}

export async function findServerSignInRequest(
  userCode: string,
  now = Date.now()
): Promise<ServerSignInRequestView | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM server_sign_in_requests WHERE user_code = ? AND expires_at > ?',
      args: [userCode, now]
    })
  ).rows[0]
  return row ? toView(row) : null
}

/** The signed-in person's answer from the approval page; only a pending request takes one. */
export async function decideServerSignInRequest(input: {
  userCode: string
  userId: string
  orgId: string
  approve: boolean
  now?: number
}): Promise<boolean> {
  const db = await getDatabase()
  const now = input.now ?? Date.now()
  const result = await db.execute({
    sql: `UPDATE server_sign_in_requests
          SET status = ?, approved_user_id = ?, approved_org_id = ?
          WHERE user_code = ? AND status = 'pending' AND expires_at > ?`,
    args: [
      input.approve ? 'approved' : 'denied',
      input.approve ? input.userId : null,
      input.approve ? input.orgId : null,
      input.userCode,
      now
    ]
  })
  return result.rowsAffected === 1
}
