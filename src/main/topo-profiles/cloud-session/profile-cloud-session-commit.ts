import { getSecretStore } from '#shared/secure-storage/secret-store'
import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import type {
  TopoProfileCloudSummary,
  TopoProfileListState
} from '#shared/topo-profiles/topo-profiles'
import { hasAllowedOrgMembership } from '#shared/topo-profiles/topo-managed-auth-gate'
import { hostCopyEnglish, type HostCopyCode } from '#shared/host-copy/host-copy'
import { errorMessage } from '#shared/errors/error-message'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import { leaveAccount } from '../../phone-account-access/leave-account'
import type { TopoCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { revokeTopoCloudSession } from '../cloud-auth/profile-cloud-client'
import {
  cloudConnectLinkEpoch,
  isCloudConnectAttemptSuperseded,
  markCloudConnectAttemptLinked
} from '../cloud-auth/profile-cloud-connect-attempts'
import { linkTopoProfileToCloud } from '../cloud-auth/profile-cloud-index'
import { loadOrCreateProfileIndex, readProfileIndex } from '../profile-index-store'
import { getTopoProfileIndexPath } from '../profile-storage-paths'
import type { TopoCloudSessionExchangeResponse } from './profile-cloud-session-exchange'
import {
  currentDesktopSession,
  topoCloudSessionKey,
  pendingSessionSave,
  readStoredTeamPolicySession,
  captureSessionBeforeSignIn,
  usesDesktopSessionPort,
  type TopoCloudSession,
  type TopoCloudSessionReadResult
} from './profile-cloud-session-store'
import {
  loadCloudSessionOnMiss,
  readCloudSession,
  restoreCloudSession,
  sessionFromExchange,
  signInCloudSession
} from './profile-cloud-session-owner'

export type CloudAccountTransition = {
  /** The profile receiving the account, captured when the sign-in started. */
  profileId: string
  nextUserId: string
  /** The profile's account before the change; null when it has none. */
  currentUserId: string | null
}

export type CloudSessionCommitGuards = {
  /** Aborted when the person cancels; checked after the exchange, before anything is saved. */
  signal?: AbortSignal
  /** Refuse memory-only and plaintext saves instead of falling back to them. */
  requireSealedStorage?: boolean
  /** A reason this account may not replace the current one (for example, links it does not own). */
  mayCommit?: (transition: CloudAccountTransition) => string | null
  /** The link epoch when the sign-in began; a sign-out or another sign-in since then cancels it. */
  expectedLinkEpoch?: number
}

export type CloudSessionCommitOutcome =
  | { status: 'committed'; list: TopoProfileListState }
  | { status: 'cancelled' }
  | {
      status: 'refused'
      error: string
      /** Set for the organization-policy refusals, so a client can show them in its own language. */
      errorCode?: HostCopyCode
      errorParams?: Record<string, string>
    }

type CommitArgs = {
  config: TopoCloudAuthConfig
  profileId: string
  userDataPath: string
  attempt: number
  exchange: TopoCloudSessionExchangeResponse
  guards?: CloudSessionCommitGuards
}

const accountCommits = new Map<string, Promise<void>>()

export function pendingAccountCommit(
  profileId: string,
  userDataPath: string
): Promise<void> | undefined {
  return accountCommits.size
    ? accountCommits.get(topoCloudSessionKey(profileId, userDataPath))
    : undefined
}

export function commitExchangedCloudSession(args: CommitArgs): Promise<CloudSessionCommitOutcome> {
  const key = usesDesktopSessionPort()
    ? topoCloudSessionKey(args.profileId, args.userDataPath)
    : undefined
  const install = () => installExchangedSession(args, key)
  return key ? runKeyedSerializedOperation(accountCommits, key, install) : install()
}

function refusedWith(
  errorCode: HostCopyCode,
  errorParams?: Record<string, string>
): CloudSessionCommitOutcome {
  return {
    status: 'refused',
    error: hostCopyEnglish(errorCode, errorParams),
    errorCode,
    ...(errorParams ? { errorParams } : {})
  }
}

async function installExchangedSession(
  args: CommitArgs,
  key: string | undefined
): Promise<CloudSessionCommitOutcome> {
  const { config, profileId, userDataPath, attempt, exchange, guards = {} } = args
  let committed = false
  try {
    const load = loadCloudSessionOnMiss(profileId, userDataPath)
    if (load) {
      await load
    }
    const cancelled = () =>
      isCloudConnectAttemptSuperseded(attempt) ||
      guards.signal?.aborted ||
      (guards.expectedLinkEpoch !== undefined &&
        cloudConnectLinkEpoch() !== guards.expectedLinkEpoch)
    if (cancelled()) {
      return { status: 'cancelled' }
    }
    const managedState = getManagedPolicyState()
    if (managedState.status === 'invalid') {
      return refusedWith('topoAccountOrgPolicyInvalid', { error: managedState.error })
    }
    if (
      managedState.status === 'active' &&
      !hasAllowedOrgMembership(
        exchange.organizations,
        exchange.cloud.activeOrgId,
        managedState.policy.allowedOrgIds
      )
    ) {
      return refusedWith('topoAccountOrgNotApproved')
    }
    const previousCloud = profileCloud(profileId, userDataPath)
    const changingAccount = previousCloud?.userId !== exchange.cloud.userId
    // A temporary sign-in can hide a sealed session that predates identity stamps.
    if (key && changingAccount && !getSecretStore().isEncryptionAvailable('electron-sync')) {
      const stored = await readStoredTeamPolicySession(profileId, userDataPath)
      if (cancelled()) {
        return { status: 'cancelled' }
      }
      if (stored.status === 'unreadable') {
        return { status: 'refused', error: stored.error }
      }
    }
    const checkLinks = () =>
      guards.mayCommit?.({
        profileId,
        nextUserId: exchange.cloud.userId,
        currentUserId: previousCloud?.userId ?? null
      })
    const refusal = checkLinks()
    if (refusal) {
      return { status: 'refused', error: refusal }
    }
    const replaced = readCloudSession(profileId, userDataPath)
    if (
      key &&
      replaced.status === 'unreadable' &&
      (!replaced.encryptionUnavailable || getSecretStore().isEncryptionAvailable('electron-sync'))
    ) {
      return { status: 'refused', error: replaced.error }
    }
    const previous = attributed(replaced, previousCloud)
    const undo = key ? captureSessionBeforeSignIn(profileId, userDataPath) : undefined
    const persistence = signInCloudSession(profileId, userDataPath, exchange, {
      requireSealed: guards.requireSealedStorage
    })
    const save = key && pendingSessionSave(key)
    const restore = () => {
      restoreCloudSession(profileId, userDataPath, previous)
      return key && pendingSessionSave(key)
    }
    // Link synchronously before the queued memory write can run. A failed link supersedes it.
    if (key && save && persistence !== 'memory-only') {
      await save
      if (currentDesktopSession(key)?.refreshToken !== exchange.refreshToken) {
        return { status: 'cancelled' }
      }
      const failed = undo?.()
      if (cancelled()) {
        if (!failed) {
          await restore()
        }
        return { status: 'cancelled' }
      }
      if (failed) {
        return { status: 'refused', error: 'topo_cloud_session_save_failed' }
      }
      try {
        const blocked = checkLinks()
        if (blocked) {
          throw new Error(blocked)
        }
      } catch (error) {
        await restore()
        throw error
      }
    }
    let list: TopoProfileListState
    try {
      list = linkTopoProfileToCloud(profileId, exchange.cloud, userDataPath, exchange.capabilities)
    } catch (error) {
      const published = readPublishedList(profileId, userDataPath, exchange.cloud)
      if (!published) {
        const restoring = restore()
        if (restoring) {
          await restoring
        }
        throw error
      }
      // The index already names the new account, so finish the change; the artifact cleanup marker
      // keeps artifacts fenced until a later link completes it.
      console.warn('[topo-account] Account change finished with its cleanup pending')
      list = published
    }
    committed = true
    markCloudConnectAttemptLinked(attempt)
    if (save && persistence === 'memory-only') {
      await save
    }
    if (replaced.status === 'found' && replaced.session.refreshToken !== exchange.refreshToken) {
      revokeInBackground(
        config,
        replaced.session,
        changingAccount
          ? leaveAccount(userDataPath, config, previousCloud, replaced.session)
          : undefined
      )
    }
    return { status: 'committed', list }
  } catch (error) {
    return { status: 'refused', error: errorMessage(error) }
  } finally {
    if (!committed) {
      revokeInBackground(config, sessionFromExchange(exchange))
    }
  }
}

function profileCloud(
  profileId: string,
  userDataPath: string
): TopoProfileCloudSummary | undefined {
  const profile = loadOrCreateProfileIndex(userDataPath).profiles.find((p) => p.id === profileId)
  if (!profile) {
    throw new Error('unknown_topo_profile')
  }
  return profile.cloud
}

// A restored session must carry the identity it had, or a later reader could take it for the new
// account's; one nobody can attribute is not restored.
function attributed(
  previous: TopoCloudSessionReadResult,
  cloud: TopoProfileCloudSummary | undefined
): TopoCloudSessionReadResult {
  if (previous.status !== 'found' || previous.session.identity) {
    return previous
  }
  if (!cloud) {
    return { status: 'missing', persistence: 'none' }
  }
  const identity = { userId: cloud.userId, cloudProfileId: cloud.cloudProfileId }
  return { ...previous, session: { ...previous.session, identity } }
}

function readPublishedList(
  profileId: string,
  userDataPath: string,
  cloud: TopoProfileCloudSummary
): TopoProfileListState | null {
  try {
    const index = readProfileIndex(getTopoProfileIndexPath(userDataPath))
    const linked = index?.profiles.find((profile) => profile.id === profileId)?.cloud
    return index &&
      linked?.userId === cloud.userId &&
      linked.cloudProfileId === cloud.cloudProfileId
      ? { activeProfileId: index.activeProfileId, profiles: index.profiles }
      : null
  } catch {
    return null
  }
}

// Best effort: a session nobody keeps should not stay live in the cloud's machine list.
function revokeInBackground(
  config: TopoCloudAuthConfig,
  session: TopoCloudSession,
  first?: Promise<void>
): void {
  void Promise.resolve(first)
    .then(() => revokeTopoCloudSession(config, session))
    .catch(() => console.warn('[topo-account] Could not revoke an unused sign-in'))
}
