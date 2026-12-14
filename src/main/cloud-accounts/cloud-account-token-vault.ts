import fs from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from '@topo/process-host'
import type { CloudTokenVaultKind } from '../../shared/cloud-accounts/cloud-account-types'
import { hasSecretStore } from '../../shared/secure-storage/secret-store'
import {
  requireEncryptedSecretStore,
  sealProjectSecretString,
  unsealProjectSecretString,
  writePrivateSecretStoreFile
} from '../credentials/project-secrets/project-secret-sealing'

export const CLOUD_ACCOUNTS_KEYCHAIN_SERVICE = 'topo.cloud-accounts'
const SECURITY_TIMEOUT_MS = 10_000
const ITEM_NOT_FOUND = 44
const SAFE_VALUE = /^[A-Za-z0-9._~+/=-]+$/

export type CloudTokenVault = {
  kind: () => CloudTokenVaultKind
  read: (accountId: string) => Promise<string | null>
  write: (accountId: string, token: string) => Promise<void>
  remove: (accountId: string) => Promise<void>
}

async function runSecurity(args: string[], input?: string) {
  try {
    return await runProcess({
      program: '/usr/bin/security',
      args,
      input,
      timeoutMs: SECURITY_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024
    })
  } catch {
    // Child-process errors may embed the token.
    throw new Error('The macOS Keychain could not be reached.')
  }
}

function requireSafe(value: string, what: string): void {
  if (!SAFE_VALUE.test(value)) {
    throw new Error(`The ${what} has characters the Keychain call does not accept.`)
  }
}

/** `security -i` takes the token on stdin, so it never shows in the process list. */
export function createKeychainCloudTokenVault(
  service = CLOUD_ACCOUNTS_KEYCHAIN_SERVICE
): CloudTokenVault {
  return {
    kind: () => 'keychain',
    read: async (accountId) => {
      requireSafe(accountId, 'account id')
      const result = await runSecurity([
        'find-generic-password',
        '-s',
        service,
        '-a',
        accountId,
        '-w'
      ])
      if (result.code === ITEM_NOT_FOUND) {
        return null
      }
      if (result.code !== 0 || result.timedOut) {
        throw new Error('The macOS Keychain refused to read the cloud account token.')
      }
      return result.stdout.trim() || null
    },
    write: async (accountId, token) => {
      requireSafe(accountId, 'account id')
      requireSafe(token, 'token')
      const input = `add-generic-password -U -s "${service}" -a "${accountId}" -l "Topo cloud account" -w "${token}"\n`
      const result = await runSecurity(['-i'], input)
      if (result.code !== 0 || result.timedOut) {
        throw new Error('The macOS Keychain refused to save the cloud account token.')
      }
    },
    remove: async (accountId) => {
      requireSafe(accountId, 'account id')
      const result = await runSecurity(['delete-generic-password', '-s', service, '-a', accountId])
      if (result.code !== 0 && result.code !== ITEM_NOT_FOUND) {
        throw new Error('The macOS Keychain refused to delete the cloud account token.')
      }
    }
  }
}

type SealedTokenFile = { version: 1; tokens: Record<string, string> }

/** Linux and Windows have no `security`; tokens go sealed by the OS secret store into a private file. */
export function createSealedFileCloudTokenVault(filePath: string): CloudTokenVault {
  let queue: Promise<unknown> = Promise.resolve()
  const load = async (): Promise<SealedTokenFile> => {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(filePath, 'utf8'))
      const tokens: Record<string, string> = {}
      const stored =
        typeof parsed === 'object' && parsed !== null && 'tokens' in parsed ? parsed.tokens : null
      if (typeof stored === 'object' && stored !== null) {
        for (const [accountId, sealed] of Object.entries(stored)) {
          if (typeof sealed === 'string') {
            tokens[accountId] = sealed
          }
        }
      }
      return { version: 1, tokens }
    } catch {
      return { version: 1, tokens: {} }
    }
  }
  const mutate = (change: (file: SealedTokenFile) => Promise<void>): Promise<void> => {
    const run = queue.then(async () => {
      const file = await load()
      await change(file)
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      await writePrivateSecretStoreFile(filePath, JSON.stringify(file))
    })
    queue = run.catch(() => undefined)
    return run
  }
  return {
    kind: () => {
      if (!hasSecretStore()) {
        return 'unavailable'
      }
      try {
        requireEncryptedSecretStore()
        return 'sealed-file'
      } catch {
        return 'unavailable'
      }
    },
    read: async (accountId) => {
      const sealed = (await load()).tokens[accountId]
      return sealed ? unsealProjectSecretString(sealed) : null
    },
    write: (accountId, token) =>
      mutate(async (file) => {
        file.tokens[accountId] = await sealProjectSecretString(token)
      }),
    remove: (accountId) =>
      mutate(async (file) => {
        delete file.tokens[accountId]
      })
  }
}
