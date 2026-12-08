import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { getSecretStore } from '../../shared/secret-store'
import { writeCredentialFileAtomic } from '../credentials/integration-credential-file'
import type { AntigravityAccountSummary } from '../../shared/antigravity-account-types'
import { MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH } from '../../shared/agent-accounts/managed-account-display-names'
import { parseAntigravityNativeCredential } from './native-credential-codec'
import { readPrivateWindowsFile } from '../../shared/secure-storage/secure-path-windows-acl'

export type StoredAntigravityAccount = AntigravityAccountSummary & {
  credentials: string
}
/** agy's login as Topo last read it, keyed by the fingerprint its keychain item had then, so a
 *  later listing can name it without reading the secret, which may raise a keychain dialog. */
export type VerifiedAntigravityLogin = {
  fingerprint: string
  email: string | null
  subject: string | null
  authMethod: string
  accountId: string | null
  /** When the login's access token expires; absent where agy saved none, and in older vaults. */
  expiresAt?: number
  /** The login has no refresh token, so agy can't renew it once its access token expires. */
  cannotRefresh?: true
  /** Read by a build that records the two fields above; older builds' entries say nothing of them. */
  expiryRead?: true
}
export type AntigravityAccountVault = {
  accounts: StoredAntigravityAccount[]
  selectedAccountId: string | null
  /** Older builds drop it when they write the vault; Topo then reads the login again on request. */
  verifiedLogin?: VerifiedAntigravityLogin
}
export type AntigravityAccountStore = {
  read(): AntigravityAccountVault
  write(vault: AntigravityAccountVault): void
}

const MAX_VAULT_BYTES = 4 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAccount(value: unknown): value is StoredAntigravityAccount {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    (value.email === null || typeof value.email === 'string') &&
    (value.subject === null || typeof value.subject === 'string') &&
    typeof value.authMethod === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number' &&
    typeof value.credentials === 'string'
  )
}

const nullableString = (value: unknown): boolean => value === null || typeof value === 'string'

function sanitizeStoredDisplayName(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH
    ? trimmed
    : undefined
}

function isVerifiedLogin(value: unknown): value is VerifiedAntigravityLogin {
  return (
    isRecord(value) &&
    typeof value.fingerprint === 'string' &&
    nullableString(value.email) &&
    nullableString(value.subject) &&
    typeof value.authMethod === 'string' &&
    nullableString(value.accountId) &&
    (value.expiresAt === undefined || Number.isFinite(value.expiresAt)) &&
    (value.cannotRefresh === undefined || value.cannotRefresh === true) &&
    (value.expiryRead === undefined || value.expiryRead === true)
  )
}

function requireProtection(): void {
  const secrets = getSecretStore()
  // A headless server seals with a key kept beside its data and always reports that gap, so a gap
  // alone is no refusal; `none` (e.g. Linux basic_text) or an unstated seal leaves the file readable.
  const sealing = secrets.describeSealing?.()
  if (!secrets.isEncryptionAvailable() || !sealing || sealing.kind === 'none') {
    throw new Error(
      'Protected secret storage is unavailable; Antigravity accounts were not changed.'
    )
  }
}

export function createEncryptedAntigravityAccountStore(
  path: string,
  parseCredential = parseAntigravityNativeCredential
): AntigravityAccountStore {
  return {
    read() {
      if (!existsSync(path)) {
        return { accounts: [], selectedAccountId: null }
      }
      requireProtection()
      let stage: 'file access' | 'decryption' | 'JSON parsing' | 'account validation' =
        'file access'
      try {
        const stat = lstatSync(path)
        if (
          !stat.isFile() ||
          stat.size > MAX_VAULT_BYTES ||
          (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
        ) {
          throw new Error('unsafe vault')
        }
        const raw =
          process.platform === 'win32'
            ? readPrivateWindowsFile(path, MAX_VAULT_BYTES)
            : readFileSync(path)
        if (!raw) {
          throw new Error('vault disappeared')
        }
        stage = 'decryption'
        const decrypted = getSecretStore().decryptString(raw)
        stage = 'JSON parsing'
        const value: unknown = JSON.parse(decrypted)
        stage = 'account validation'
        if (
          !isRecord(value) ||
          !Array.isArray(value.accounts) ||
          !value.accounts.every(isAccount) ||
          (value.selectedAccountId !== null && typeof value.selectedAccountId !== 'string')
        ) {
          throw new Error('invalid vault')
        }
        const ids = new Set(value.accounts.map((account) => account.id))
        if (
          ids.size !== value.accounts.length ||
          (value.selectedAccountId !== null && !ids.has(value.selectedAccountId))
        ) {
          throw new Error('invalid selection')
        }
        for (const account of value.accounts) {
          const credential = parseCredential(account.credentials)
          // agy refreshes drop the id_token, so a saved account may hold a credential without one,
          // and one saved before Google named it has no subject to check.
          if (
            credential.authMethod !== account.authMethod ||
            (credential.identity !== null &&
              account.subject !== null &&
              credential.identity.subject !== account.subject)
          ) {
            throw new Error('inconsistent identity')
          }
        }
        return {
          // Older builds cached quota readings in `usage`; drop them so the next write removes them.
          accounts: value.accounts.map(
            ({
              usage: _usage,
              displayName,
              ...account
            }: StoredAntigravityAccount & { usage?: unknown; displayName?: unknown }) => {
              const validDisplayName = sanitizeStoredDisplayName(displayName)
              return { ...account, ...(validDisplayName ? { displayName: validDisplayName } : {}) }
            }
          ),
          selectedAccountId: value.selectedAccountId,
          // A malformed cache only costs a read on request, so it never fails the vault.
          ...(isVerifiedLogin(value.verifiedLogin)
            ? {
                verifiedLogin: {
                  fingerprint: value.verifiedLogin.fingerprint,
                  email: value.verifiedLogin.email,
                  subject: value.verifiedLogin.subject,
                  authMethod: value.verifiedLogin.authMethod,
                  accountId: value.verifiedLogin.accountId,
                  ...(value.verifiedLogin.expiresAt === undefined
                    ? {}
                    : { expiresAt: value.verifiedLogin.expiresAt }),
                  ...(value.verifiedLogin.cannotRefresh ? { cannotRefresh: true as const } : {}),
                  ...(value.verifiedLogin.expiryRead ? { expiryRead: true as const } : {})
                }
              }
            : {})
        }
      } catch {
        throw new Error(
          `Antigravity account snapshots could not be read (failed stage: ${stage}); the existing vault was preserved.`
        )
      }
    },
    write(vault) {
      requireProtection()
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      try {
        const encrypted = getSecretStore().encryptString(JSON.stringify(vault))
        if (encrypted.length > MAX_VAULT_BYTES) {
          throw new Error('vault exceeds readable size')
        }
        writeCredentialFileAtomic(path, encrypted, undefined, true)
        if (process.platform !== 'win32' && (statSync(path).mode & 0o077) !== 0) {
          throw new Error('unsafe permissions')
        }
      } catch {
        throw new Error('Antigravity account snapshots could not be saved.')
      }
    }
  }
}
