import { z } from 'zod'
import { listMemberships } from '../accounts/organizations'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { requireDesktopCaller } from './access-token-auth'
import { redeemAuthorizationCode } from './authorization-codes'
import { cloudAccountState, desktopSessionResponse } from './desktop-session-response'
import {
  createDesktopSession,
  refreshDesktopSession,
  RefreshTokenRejectedError,
  reissueAccessToken,
  revokeDesktopSession,
  sessionForRefreshToken,
  setSessionActiveOrg
} from './desktop-sessions'

// The desktop's per-install id format (profile-cloud-refresh-wake-token.ts).
export const MACHINE_ID = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)
const TOKEN = z.string().min(1).max(4096)
const ORG_ID = z.string().min(1).max(128)

const SessionBody = z.object({
  code: TOKEN,
  codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  nonce: z.string().min(1).max(512),
  redirectUri: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
  localProfileId: z.string().min(1).max(256),
  machineId: MACHINE_ID.optional()
})

export async function exchangeSessionCode(request: Request) {
  const body = await readJsonBody(request, SessionBody)
  const grant = await redeemAuthorizationCode(body)
  if (!grant) {
    throw new HttpError(400, 'invalid_grant')
  }
  return desktopSessionResponse(await createDesktopSession(grant, body.machineId ?? null))
}

const RefreshBody = z.object({ refreshToken: TOKEN, machineId: MACHINE_ID.optional() })

export async function refreshSession(request: Request) {
  const body = await readJsonBody(request, RefreshBody)
  try {
    return await desktopSessionResponse(
      await refreshDesktopSession(body.refreshToken, body.machineId ?? null)
    )
  } catch (error) {
    if (error instanceof RefreshTokenRejectedError) {
      throw new HttpError(401, 'invalid_refresh_token')
    }
    throw error
  }
}

export async function readCapabilities(request: Request) {
  const caller = await requireDesktopCaller(request)
  await readJsonBody(request, z.object({}))
  return cloudAccountState(caller.session)
}

async function requireMembership(userId: string, orgId: string): Promise<void> {
  if (!(await listMemberships(userId)).some((org) => org.orgId === orgId)) {
    throw new HttpError(403, 'org_not_found')
  }
}

const ProfileBody = z.object({
  orgId: ORG_ID.optional(),
  name: z.string().max(256).optional(),
  refreshToken: TOKEN
})

/** Links the desktop profile to an organization; the refresh token proves the long-lived sign-in. */
export async function linkCloudProfile(request: Request) {
  const caller = await requireDesktopCaller(request)
  const body = await readJsonBody(request, ProfileBody)
  const proven = await sessionForRefreshToken(body.refreshToken)
  if (proven?.id !== caller.session.id) {
    throw new HttpError(403, 'session_mismatch')
  }
  let session = caller.session
  if (body.orgId && body.orgId !== session.activeOrgId) {
    await requireMembership(caller.userId, body.orgId)
    await setSessionActiveOrg(session.id, body.orgId)
    session = { ...session, activeOrgId: body.orgId }
  }
  return desktopSessionResponse({
    session,
    refreshToken: body.refreshToken,
    ...(await reissueAccessToken(session))
  })
}

export async function selectOrg(request: Request) {
  const caller = await requireDesktopCaller(request)
  const { orgId } = await readJsonBody(request, z.object({ orgId: ORG_ID }))
  await requireMembership(caller.userId, orgId)
  await setSessionActiveOrg(caller.session.id, orgId)
  return cloudAccountState({ ...caller.session, activeOrgId: orgId })
}

/** Idempotent: an unknown or already revoked token still answers ok, so sign-out never sticks. */
export async function logOut(request: Request) {
  const { refreshToken } = await readJsonBody(request, z.object({ refreshToken: TOKEN }))
  const session = await sessionForRefreshToken(refreshToken)
  if (session) {
    await revokeDesktopSession(session.id)
  }
  return { ok: true }
}
