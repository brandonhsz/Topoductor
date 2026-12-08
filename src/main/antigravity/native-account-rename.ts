import { normalizeManagedAccountDisplayName } from '../../shared/agent-accounts/managed-account-display-names'
import type { AntigravityAccountStore } from './native-account-store'

/** Sets or clears a saved account's custom display name in the vault without touching native credentials. */
export function renameAntigravityVaultAccount(
  store: AntigravityAccountStore,
  accountId: string,
  displayName: string | null
): { accountId: string; displayName: string | null } {
  const normalized = normalizeManagedAccountDisplayName(displayName)
  const vault = store.read()
  const account = vault.accounts.find((entry) => entry.id === accountId)
  if (!account) {
    throw new Error('Antigravity account was not found.')
  }
  if ((account.displayName ?? null) !== normalized) {
    if (normalized === null) {
      delete account.displayName
    } else {
      account.displayName = normalized
    }
    store.write(vault)
  }
  return { accountId: account.id, displayName: account.displayName ?? null }
}
