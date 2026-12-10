import { listMemberships, type OrganizationMembership } from '../accounts/organizations'
import { findUserById } from '../accounts/user-accounts'
import { HttpError } from '../http/json-endpoint'
import { cloudCapabilities, type CloudCapabilities } from './cloud-capability-flags'
import { cloudProfileId, type DesktopSession } from './desktop-sessions'

export type CloudSummary = {
  cloudProfileId: string
  userId: string
  email: string
  displayName?: string
  activeOrgId: string
  activeOrgName?: string
  linkedAt: number
}

export type CloudAccountState = {
  cloud: CloudSummary
  organizations: { orgId: string; name: string; role: string }[]
  capabilities: CloudCapabilities
}

/** What /capabilities and /org answer, and what every session response carries. */
export async function cloudAccountState(session: DesktopSession): Promise<CloudAccountState> {
  const user = await findUserById(session.userId)
  if (!user) {
    throw new HttpError(401, 'invalid_token')
  }
  const organizations: OrganizationMembership[] = await listMemberships(user.id)
  const active = organizations.find((org) => org.orgId === session.activeOrgId)
  return {
    cloud: {
      cloudProfileId: cloudProfileId(user.id, session.localProfileId),
      userId: user.id,
      email: user.email,
      ...(user.displayName ? { displayName: user.displayName } : {}),
      activeOrgId: session.activeOrgId,
      ...(active ? { activeOrgName: active.name } : {}),
      linkedAt: session.signedInAt
    },
    organizations,
    capabilities: cloudCapabilities()
  }
}

export async function desktopSessionResponse(tokens: {
  session: DesktopSession
  accessToken: string
  refreshToken: string
  expiresAt: number
}): Promise<CloudAccountState & { accessToken: string; refreshToken: string; expiresAt: number }> {
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    ...(await cloudAccountState(tokens.session))
  }
}
