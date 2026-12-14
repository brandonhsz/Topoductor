import {
  cloudAccountStatusFor,
  type CloudAccount,
  type CloudProviderId,
  type CloudTokenInspection
} from '../../shared/cloud-accounts/cloud-account-types'
import { CloudAccountError } from './cloud-account-error'

/** What "Test access" learns: a rejected token turns the account invalid; a network error does not. */
export async function checkCloudAccountToken(
  account: CloudAccount,
  token: string | null,
  now: number,
  inspect: (provider: CloudProviderId, token: string) => Promise<CloudTokenInspection>
): Promise<Partial<CloudAccount>> {
  if (!token) {
    return { status: 'invalid', error: 'The token is missing from the keychain.' }
  }
  try {
    const inspection = await inspect(account.provider, token)
    const scope = inspection.scopes.find((entry) => entry.id === account.scopeId)
    return scope
      ? {
          status: cloudAccountStatusFor(inspection.expiresAt, now),
          expiresAt: inspection.expiresAt,
          identity: inspection.identity,
          scopeName: scope.name,
          error: undefined
        }
      : { status: 'invalid', error: 'The token no longer reaches this team or account.' }
  } catch (error) {
    return error instanceof CloudAccountError
      ? { status: 'invalid', error: error.message }
      : { error: error instanceof Error ? error.message : String(error) }
  }
}
