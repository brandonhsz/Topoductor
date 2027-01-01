import { writeSecureFileAsync } from '#shared/secure-storage/secure-file-async-write'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { englishTranslate } from '#shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { getSecretStore, hasSecretStore } from '#shared/secure-storage/secret-store'
import {
  TopoCloudSessionStorageRefusedError,
  sealedStorageRefusal
} from './profile-cloud-session-sealing'
import { isUnreadableError, writeSecureJsonFile } from '#shared/secure-storage/secure-file'
import {
  MAX_MEMORY_CLOUD_SESSIONS,
  type TopoCloudCapabilities,
  type TopoCloudOrgSummary,
  type TopoCloudSessionPersistence
} from '#shared/topo-profiles/topo-profiles'
import { normalizeProfileIndex } from '../profile-index-schema'
import { getTopoProfileDirectory, getTopoProfileIndexPath } from '../profile-storage-paths'
import { allowsPlaintextTopoCloudSession } from '../cloud-auth/profile-cloud-auth-config'
import {
  decodeStoredTopoCloudSession,
  decodeStoredTopoCloudSessionForRead,
  isTopoCloudSession,
  sealedSessionFormat,
  type PersistedEncryptedSession,
  type PersistedPlaintextSession
} from './profile-cloud-session-codec'
import { observeActiveTeamSession } from '../cloud-auth/active-team-capabilities'
import type { TopoCloudWakeToken } from './profile-cloud-session-exchange'

export type TopoCloudSession = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  capabilities: TopoCloudCapabilities
  organizations?: TopoCloudOrgSummary[]
  /** Whose tokens these are, so a profile linked to someone else never uses them. Absent on older files. */
  identity?: TopoCloudSessionIdentity
  /** The last refresh's wake token, kept so a launch can dial before the next refresh. */
  wakeToken?: TopoCloudWakeToken
  /** This computer's key as the sign-in service was last told it. */
  computerKey?: string
}

export type TopoCloudSessionIdentity = { userId: string; cloudProfileId: string }

export type TopoCloudSessionReadResult =
  | { status: 'found'; session: TopoCloudSession; persistence: TopoCloudSessionPersistence }
  | { status: 'missing'; persistence: 'none' }
  | { status: 'decrypt-failed'; persistence: 'none'; error: string }
  /** A locked keyring allows a session in memory. No unreadable file may be replaced. */
  | { status: 'unreadable'; persistence: 'none'; error: string; encryptionUnavailable?: true }

const memorySessions = new Map<string, TopoCloudSessionReadResult>()

function rememberMemorySession(key: string, session: TopoCloudSessionReadResult): void {
  memorySessions.delete(key)
  memorySessions.set(key, session)
  while (memorySessions.size > MAX_MEMORY_CLOUD_SESSIONS) {
    const oldest = memorySessions.keys().next()
    if (oldest.done || oldest.value === key) {
      break
    }
    memorySessions.delete(oldest.value)
  }
}

export function topoCloudSessionKey(profileId: string, userDataPath: string): string {
  return `${userDataPath}\0${profileId}`
}

export function getTopoCloudSessionPath(profileId: string, userDataPath: string): string {
  return join(getTopoProfileDirectory(profileId, userDataPath), 'account-session.json.enc')
}

// Disk may hold spent tokens: retry unsaved rotations on reads/quit until saved or superseded.
const unsavedRotations = new Map<
  string,
  { session: TopoCloudSession; retry: () => void; memoryOnly?: boolean }
>()
const saves = new Map<string, Promise<void>>()
const loads = new Map<string, Promise<TopoCloudSessionReadResult | undefined>>()

export function usesDesktopSessionPort(): boolean {
  return hasSecretStore() && !!getSecretStore().encryptStringAsync
}

function encryptedSession(cipher: Buffer): PersistedEncryptedSession {
  return {
    version: 1,
    format: sealedSessionFormat(getSecretStore()),
    savedAt: Date.now(),
    ciphertext: cipher.toString('base64')
  }
}

// The pending entry is also the write fence. A replacement supersedes it and sign-out removes it.
async function savePendingSessions(key: string, path: string): Promise<void> {
  try {
    for (;;) {
      const pending = unsavedRotations.get(key)
      if (!pending) {
        return
      }
      const { session } = pending
      try {
        const secrets = getSecretStore()
        const current = () => unsavedRotations.get(key) === pending
        if (pending.memoryOnly) {
          if (!secrets.sessionMemory) {
            return
          }
          const file = await sessionFileVersion(path)
          // At capacity, capture recency only after earlier publications have updated the cache.
          if (memorySessions.size === MAX_MEMORY_CLOUD_SESSIONS) {
            for (const [other, save] of saves) {
              if (other === key) {
                break
              }
              await save
            }
          }
          if (!current()) {
            continue
          }
          const recent =
            memorySessions.size === MAX_MEMORY_CLOUD_SESSIONS
              ? [...memorySessions.keys()]
              : undefined
          await secrets.sessionMemory.write(key, JSON.stringify({ session, file }), recent)
          if (current()) {
            unsavedRotations.delete(key)
            rememberMemorySession(key, { status: 'found', session, persistence: 'memory-only' })
          }
          continue
        }
        if (!secrets.encryptStringAsync || !secrets.isEncryptionAvailable('electron-sync')) {
          return
        }
        const cipher = await secrets.encryptStringAsync(JSON.stringify(session), 'electron-sync')
        if (current()) {
          await writeSecureFileAsync(path, JSON.stringify(encryptedSession(cipher), null, 2), {
            durable: 'compatible',
            shouldPublish: current,
            onPublished: () => {
              unsavedRotations.delete(key)
              if (memorySessions.get(key)?.persistence !== 'encrypted') {
                secrets.sessionMemory?.delete(key)
              }
              rememberMemorySession(key, { status: 'found', session, persistence: 'encrypted' })
            }
          })
        }
      } catch {
        if (unsavedRotations.get(key) === pending) {
          // Keep the newest tokens for retry. A lost port says nothing about the existing file.
          return
        }
      }
    }
  } finally {
    saves.delete(key)
  }
}

export function currentDesktopSession(key: string): TopoCloudSession | undefined {
  const cached = unsavedRotations.get(key) ?? memorySessions.get(key)
  return cached && 'session' in cached ? cached.session : undefined
}

export async function awaitNewProfileSession(
  profileId: string,
  userDataPath: string
): Promise<void> {
  const key = topoCloudSessionKey(profileId, userDataPath)
  await pendingSessionSave(key)
  if (unsavedRotations.has(key)) {
    throw new Error('topo_cloud_session_save_failed')
  }
}

export function pendingSessionSave(key: string): Promise<void> | undefined {
  return saves.get(key)
}

// A failed replacement never reached rename. Restore the original cache and any earlier retry.
export function captureSessionBeforeSignIn(profileId: string, userDataPath: string): () => boolean {
  const key = topoCloudSessionKey(profileId, userDataPath)
  const pending = unsavedRotations.get(key)
  return () => {
    if (!unsavedRotations.delete(key)) {
      return false
    }
    if (pending) {
      unsavedRotations.set(key, pending)
    }
    observeActiveTeamSession(userDataPath, profileId, currentDesktopSession(key))
    return true
  }
}

export async function settleSessionSaves(): Promise<boolean> {
  flushUnsavedTopoCloudSessions()
  while (saves.size) {
    await Promise.all(saves.values())
  }
  return unsavedRotations.size === 0
}

function writeTopoCloudSession(
  profileId: string,
  userDataPath: string,
  session: TopoCloudSession,
  requireSealed = false
): TopoCloudSessionPersistence {
  const cacheKey = topoCloudSessionKey(profileId, userDataPath)
  const secrets = getSecretStore()
  // Checked at write time: the store can change while a remote sign-in waits on the browser.
  const refusal = requireSealed ? sealedStorageRefusal(secrets) : null
  if (refusal) {
    throw new TopoCloudSessionStorageRefusedError(refusal)
  }
  if (secrets.encryptStringAsync) {
    loads.delete(cacheKey)
    const memoryOnly = !secrets.isEncryptionAvailable('electron-sync')
    if (!memoryOnly || secrets.sessionMemory) {
      // Pending entries take precedence on reads. Keep the previous cache until publication.
      const retry = () => {
        if (!saves.has(cacheKey)) {
          const path = getTopoCloudSessionPath(profileId, userDataPath)
          saves.set(
            cacheKey,
            Promise.resolve().then(() => savePendingSessions(cacheKey, path))
          )
        }
      }
      unsavedRotations.set(cacheKey, { session, retry, memoryOnly })
      retry()
      return memoryOnly ? 'memory-only' : 'encrypted'
    }
  } else if (secrets.isEncryptionAvailable()) {
    writeSecureJsonFile(
      getTopoCloudSessionPath(profileId, userDataPath),
      encryptedSession(secrets.encryptString(JSON.stringify(session)))
    )
    rememberMemorySession(cacheKey, { status: 'found', session, persistence: 'encrypted' })
    return 'encrypted'
  }

  if (!secrets.encryptStringAsync && allowsPlaintextTopoCloudSession()) {
    const plaintext: PersistedPlaintextSession = {
      version: 1,
      format: 'dev-plaintext-v1',
      savedAt: Date.now(),
      session
    }
    writeSecureJsonFile(getTopoCloudSessionPath(profileId, userDataPath), plaintext)
    rememberMemorySession(cacheKey, { status: 'found', session, persistence: 'dev-plaintext' })
    return 'dev-plaintext'
  }

  // Production refresh tokens must not fall back to plaintext; retain them in memory until restart.
  unsavedRotations.delete(cacheKey)
  rememberMemorySession(cacheKey, { status: 'found', session, persistence: 'memory-only' })
  return 'memory-only'
}

export function saveTopoCloudSession(
  profileId: string,
  userDataPath: string,
  session: TopoCloudSession,
  options: { spentOnFailure?: boolean; requireSealed?: boolean } = {}
): TopoCloudSessionPersistence {
  const key = topoCloudSessionKey(profileId, userDataPath)
  try {
    const persistence = writeTopoCloudSession(
      profileId,
      userDataPath,
      session,
      options.requireSealed
    )
    if (!saves.has(key)) {
      unsavedRotations.delete(key)
    }
    observeActiveTeamSession(userDataPath, profileId, session)
    return persistence
  } catch (error) {
    if (!options.spentOnFailure) {
      throw error
    }
    // Losing rotated tokens would replay spent disk tokens and risk revoking the family.
    unsavedRotations.set(key, {
      session,
      retry: () => {
        try {
          writeTopoCloudSession(profileId, userDataPath, session)
          unsavedRotations.delete(key)
        } catch {
          // Retry on the next read or quit flush.
        }
      }
    })
    observeActiveTeamSession(userDataPath, profileId, session)
    try {
      rmSync(getTopoCloudSessionPath(profileId, userDataPath), { force: true })
    } catch {
      // A spent token left on disk costs one sign-in after restart, never a loop.
    }
    return 'memory-only'
  }
}

export function flushUnsavedTopoCloudSessions(): void {
  for (const pending of unsavedRotations.values()) {
    pending.retry()
  }
}

export function readTopoCloudSession(
  profileId: string,
  userDataPath: string
): TopoCloudSessionReadResult {
  const cacheKey = topoCloudSessionKey(profileId, userDataPath)
  unsavedRotations.get(cacheKey)?.retry()
  const unsaved = unsavedRotations.get(cacheKey)
  if (unsaved) {
    return {
      status: 'found',
      session: unsaved.session,
      persistence: saves.has(cacheKey) && !unsaved.memoryOnly ? 'encrypted' : 'memory-only'
    }
  }
  const memorySession = memorySessions.get(cacheKey)
  if (memorySession) {
    memorySessions.delete(cacheKey)
    memorySessions.set(cacheKey, memorySession)
    return memorySession
  }
  if (usesDesktopSessionPort()) {
    return unreadableSession()
  }

  const path = getTopoCloudSessionPath(profileId, userDataPath)
  if (!existsSync(path)) {
    return { status: 'missing', persistence: 'none' }
  }

  try {
    const result = decodeStoredTopoCloudSession(readFileSync(path, 'utf-8'))
    if (result.status === 'found' && result.persistence !== 'none') {
      rememberMemorySession(cacheKey, result)
    }
    return result
  } catch (error) {
    return isUnreadableError(error) ? unreadableSession() : decryptFailed()
  }
}

function decryptFailed(): TopoCloudSessionReadResult {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return {
    status: 'decrypt-failed',
    persistence: 'none',
    error: translate(
      'topoProfiles.session.errors.decryptFailed',
      'Could not decrypt saved Topo account session.'
    )
  }
}

function unreadableSession(): TopoCloudSessionReadResult {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return {
    status: 'unreadable',
    persistence: 'none',
    error: translate(
      'topoProfiles.session.errors.readFailed',
      'Cannot read the saved Topo account session: the read failed.'
    )
  }
}

export function loadDesktopSession(
  profileId: string,
  userDataPath: string
): Promise<TopoCloudSessionReadResult | undefined> | undefined {
  const key = topoCloudSessionKey(profileId, userDataPath)
  if (!usesDesktopSessionPort() || currentDesktopSession(key)) {
    return
  }
  const loading = loads.get(key)
  if (loading) {
    return loading
  }
  const memory = getSecretStore().sessionMemory
  const retained = memory?.read(key)
  const source = retained
    ? readMemorySession(retained, profileId, userDataPath, () => {
        if (loads.get(key) === load) {
          memory?.delete(key)
        }
      })
    : readStoredTeamPolicySession(profileId, userDataPath)
  const load = source.then((result) => {
    if (loads.get(key) !== load) {
      return undefined
    }
    loads.delete(key)
    rememberMemorySession(key, result)
    if (result.status === 'found') {
      observeActiveTeamSession(userDataPath, profileId, result.session)
    }
    return result
  })
  loads.set(key, load)
  return load
}

// A successful encrypted rename supersedes memory even if its cleanup never reached the desktop.
async function sessionFileVersion(path: string): Promise<string | null> {
  try {
    const file = await stat(path, { bigint: true })
    return `${file.ino}:${file.mtimeNs}:${file.ctimeNs}`
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function readMemorySession(
  read: Promise<string | null>,
  profileId: string,
  userDataPath: string,
  discard: () => void
): Promise<TopoCloudSessionReadResult> {
  try {
    const value = await read
    if (value === null) {
      return await readStoredTeamPolicySession(profileId, userDataPath)
    }
    const { session, file }: { session: unknown; file: unknown } = JSON.parse(value)
    if (!isTopoCloudSession(session)) {
      return unreadableSession()
    }
    if (file !== (await sessionFileVersion(getTopoCloudSessionPath(profileId, userDataPath)))) {
      discard()
      return await readStoredTeamPolicySession(profileId, userDataPath)
    }
    const index = normalizeProfileIndex(
      JSON.parse(await readFile(getTopoProfileIndexPath(userDataPath), 'utf8'))
    )
    if (!index) {
      return unreadableSession()
    }
    const cloud = index.profiles.find((p) => p.id === profileId)?.cloud
    if (
      !cloud ||
      cloud.unexpectedSignoutEventId ||
      session.identity?.userId !== cloud.userId ||
      session.identity.cloudProfileId !== cloud.cloudProfileId
    ) {
      discard()
      return { status: 'missing', persistence: 'none' }
    }
    return { status: 'found', session, persistence: 'memory-only' }
  } catch {
    return unreadableSession()
  }
}

export async function readStoredTeamPolicySession(
  profileId: string,
  userDataPath: string
): Promise<TopoCloudSessionReadResult> {
  let contents: string
  try {
    contents = await readFile(getTopoCloudSessionPath(profileId, userDataPath), 'utf-8')
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? { status: 'missing', persistence: 'none' }
      : unreadableSession()
  }
  try {
    const decoded = decodeStoredTopoCloudSessionForRead(contents)
    return decoded instanceof Promise ? await decoded : decoded
  } catch (error) {
    return error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'secrets_unseal_failed')
      ? decryptFailed()
      : unreadableSession()
  }
}

export function clearMemoryCloudSession(
  profileId: string,
  userDataPath: string,
  previous?: Extract<TopoCloudSessionReadResult, { status: 'unreadable' }>
): void {
  const key = topoCloudSessionKey(profileId, userDataPath)
  loads.delete(key)
  unsavedRotations.delete(key)
  memorySessions.delete(key)
  if (hasSecretStore()) {
    getSecretStore().sessionMemory?.delete(key)
  }
  if (previous) {
    rememberMemorySession(key, previous)
  }
  observeActiveTeamSession(userDataPath, profileId, undefined, !!previous)
}

export function clearTopoCloudSession(profileId: string, userDataPath: string): void {
  clearMemoryCloudSession(profileId, userDataPath)
  rmSync(getTopoCloudSessionPath(profileId, userDataPath), { force: true })
}
