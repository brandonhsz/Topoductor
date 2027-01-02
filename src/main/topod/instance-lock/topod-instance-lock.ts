// Lock before profile load to prevent concurrent writers; terminal daemons own separate endpoints
// and deliberately survive runtime lock release and restart.
import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  compareTopodProcessIdentity,
  readTopodProcessIncarnation,
  readTopodProcessName,
  readTopodProcessStartedAtMs,
  type TopodProcessIdentityVerdict,
  type TopodProcessIncarnation
} from './topod-process-start-time'
import {
  assertTopodDataRootIsPrivate,
  TopodInstanceLockError,
  type TopodDataRootPrivacyHooks
} from './topod-data-root-privacy'
import { isProcessAlive } from '../../daemon/endpoint/identity/daemon-process-inspection'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { topodDataRootIsOnLocalDisk } from './topod-data-root-locality'
import type { TopodReclaimHintRuntime } from '#shared/remote-runtime/topod-lifecycle/topod-stale-lock-reclaim'
import { reclaimedUnexpectedExit } from '../host-lifecycle/topod-unexpected-exit'
import type { TopodUnexpectedExit } from '#shared/remote-runtime/topod-lifecycle/topod-unexpected-exit'
import { errorMessage } from '#shared/errors/error-message'
import {
  isSameBootForeignLinuxPidNamespace,
  topodLockHolderLocality,
  topodLockHolderUnverifiableError,
  type TopodPeerMachine
} from './topod-lock-holder-locality'
import {
  topodLockPeer,
  topodLockSelf,
  topodPeerIsLiveCloneMachine
} from './topod-lock-clone-machine'
import {
  MAX_TOPOD_LOCK_BYTES,
  readLockEntry,
  reclaimAndPublish,
  unlinkQuietly,
  type TopodLockRecoveryOwner
} from './topod-instance-lock-reclaim'
import {
  describeLockHolder,
  parseTopodInstanceLockRecord,
  type TopodLockRecord
} from './topod-instance-lock-record'
import { holdTopodInstanceLock, type TopodInstanceLock } from './topod-instance-lock-hold'
import {
  topodLockHolderPidNamespaceEnded,
  pathIsOnRootDevice,
  type TopodEndedPidNamespaceHooks
} from './topod-lock-ended-pid-namespace'
import { hasErrorCode } from '#shared/errors/errno-code'

export const TOPOD_LOCK_FILE_NAME = 'topod.lock'
// Allow old torn writes time to complete before treating garbled records as abandoned.
const GARBLED_LOCK_GRACE_MS = 10_000

export type TopodInstanceLockHooks = TopodDataRootPrivacyHooks &
  TopodEndedPidNamespaceHooks & {
    identity?: () => string
    version?: () => string
    now?: () => Date
    /** EPERM still proves the process exists. */
    processIsAlive?: (pid: number) => boolean
    startedAtMs?: (pid: number) => number | null
    incarnation?: (pid: number) => TopodProcessIncarnation | null
    ownerUid?: (pid: number) => number | null
    processName?: (pid: number) => string | null
    /** Only differs can reject a live PID’s identity. */
    holderIdentity?: (record: TopodLockRecord) => TopodProcessIdentityVerdict
    /** Desktop callers must first hold Electron’s single-instance lock to reclaim desktop records. */
    role?: 'topod' | 'desktop'
    /** Tighten and verify data-root permissions; defaults to on for the topod role only. */
    enforcePrivateDataRoot?: boolean
    machineIdentity?: () => string | null
    /** Establishes locality for legacy machine-less records. */
    dataRootIsOnLocalDisk?: (dataRoot: string) => boolean
    /** Explicit stale-reclaim confirmation permits judging otherwise unverifiable PIDs locally. */
    reclaimConfirmed?: (record: TopodLockRecord, role: 'holder' | 'recovery-owner') => boolean
    reclaimHintRuntime?: TopodReclaimHintRuntime | null
    bootStartedAtMs?: () => number | null
    /** Another process now holds the lock, so this one no longer has the data root to itself. */
    onExclusivityLost?: () => void
  }

function defaultIdentity(): string {
  // POSIX names can repeat across containers; filesystem permissions enforce numeric UIDs.
  return process.platform === 'win32'
    ? (userInfo().username ?? 'unknown')
    : String(process.getuid?.() ?? 'unknown')
}

/** Reclaim dead holders only; preserve live or foreign-identity ownership. */
export function acquireTopodInstanceLock(
  dataRoot: string,
  hooks: TopodInstanceLockHooks = {}
): TopodInstanceLock {
  const identity = (hooks.identity ?? defaultIdentity)()
  const readStartedAt = hooks.startedAtMs ?? readTopodProcessStartedAtMs
  const readIncarnation = hooks.incarnation ?? readTopodProcessIncarnation

  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw new TopodInstanceLockError(
      'topod_data_root_unusable',
      `Cannot create the topod data root ${dataRoot}: ${errorMessage(error)}`
    )
  }
  // Desktop profiles retain existing permissions; topod tightens its own roots.
  if (hooks.enforcePrivateDataRoot ?? (hooks.role ?? 'topod') === 'topod') {
    assertTopodDataRootIsPrivate(dataRoot, hooks)
  }

  const lockPath = join(dataRoot, TOPOD_LOCK_FILE_NAME)
  const machineIdentity = (hooks.machineIdentity ?? profileStateAccessMachineIdentity)()
  const record: TopodLockRecord = {
    pid: process.pid,
    startedAtMs: readStartedAt(process.pid),
    ...readIncarnation(process.pid),
    identity,
    version: (hooks.version ?? (() => process.env.TOPO_VERSION ?? 'unknown'))(),
    acquiredAt: (hooks.now ?? (() => new Date()))().toISOString(),
    nonce: randomUUID(),
    role: hooks.role ?? 'topod',
    ...(machineIdentity ? { machineIdentity } : {}),
    host: hostname()
  }
  const serialized = JSON.stringify(record)
  const self = topodLockSelf(record, Date.parse(record.acquiredAt), hooks.bootStartedAtMs?.())

  // Stage then hard-link so canonical records are always complete and never overwrite a holder.
  const publishContents = (contents: string): boolean => {
    const staged = `${lockPath}.staged-${process.pid}-${randomUUID()}`
    try {
      writeFileSync(staged, contents, { flag: 'wx', mode: 0o600 })
      linkSync(staged, lockPath)
      return true
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) {
        return false
      }
      throw new TopodInstanceLockError(
        'topod_data_root_unusable',
        `Cannot write the topod instance lock ${lockPath}: ${errorMessage(error)}`
      )
    } finally {
      unlinkQuietly(staged)
    }
  }
  const publish = (): boolean => publishContents(serialized)

  const lockFor = (
    previousUnexpectedExit: TopodUnexpectedExit | null = null,
    reclaimedContents?: string
  ): TopodInstanceLock =>
    holdTopodInstanceLock(lockPath, record, publish, {
      previousUnexpectedExit,
      restoreReclaimedRecord: reclaimedContents
        ? () => {
            try {
              publishContents(reclaimedContents)
            } catch {
              // Losing the notice is better than failing the caller's release.
            }
          }
        : undefined,
      onExclusivityLost: hooks.onExclusivityLost ?? (() => {})
    })
  const existingContents = publishOrReadHolder(lockPath, publish)
  if (existingContents === null) {
    return lockFor()
  }
  const judge = createLockHolderJudge({ dataRoot, lockPath, self, hooks })
  const recoveryOwner: TopodLockRecoveryOwner = {
    record: serialized,
    exited: (ownerRecord) => {
      const owner = parseTopodInstanceLockRecord(ownerRecord)
      return owner?.identity === identity && judge.recoveryOwnerExited(owner)
    }
  }
  const existing = parseTopodInstanceLockRecord(existingContents)
  if (!existing) {
    // Old torn writes become reclaimable only after the writer grace period.
    if (garbledLockIsAbandoned(lockPath)) {
      reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
      return lockFor()
    }
    throw new TopodInstanceLockError(
      'topod_instance_lock_held',
      `The topod instance lock at ${lockPath} is still being written by another process. Retry.`
    )
  }
  if (existing.identity !== identity) {
    throw new TopodInstanceLockError(
      'topod_instance_lock_foreign_identity',
      `The topod data root ${dataRoot} is locked by identity ${existing.identity} (pid ` +
        `${existing.pid}); this process runs as ${identity}. Two identities sharing one data ` +
        'root corrupts it. Give each its own TOPO_USER_DATA.'
    )
  }
  judge.assertHolderGone(existing)
  reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
  return lockFor(reclaimedUnexpectedExit(existing, record, self.bootStartedAtMs), existingContents)
}

/** Takes a free lock and answers null, or answers with the record of whoever holds it. */
function publishOrReadHolder(lockPath: string, publish: () => boolean): string | null {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (publish()) {
      return null
    }
    const entry = readLockEntry(lockPath)
    if (entry.state === 'present') {
      return entry.record
    }
    if (entry.state === 'unreadable') {
      throw new TopodInstanceLockError(
        'topod_instance_lock_unreadable',
        `The topod instance lock at ${lockPath} is unreadable or larger than ${MAX_TOPOD_LOCK_BYTES} bytes. Refusing to reclaim it without proof that its holder has exited. Stop topod and remove the stale lock manually.`
      )
    }
  }
  throw new TopodInstanceLockError(
    'topod_instance_lock_held',
    `The topod instance lock at ${lockPath} changed hands during acquisition. Retry.`
  )
}

type JudgedRole = 'holder' | 'recovery-owner'

/** Decides whether the process that a lock record names is gone, so the lock may be taken over. */
function createLockHolderJudge({
  dataRoot,
  lockPath,
  self,
  hooks
}: {
  dataRoot: string
  lockPath: string
  self: ReturnType<typeof topodLockSelf>
  hooks: TopodInstanceLockHooks
}) {
  const platform = hooks.platform ?? process.platform
  const isAlive = hooks.processIsAlive ?? isProcessAlive
  const holderIdentity =
    hooks.holderIdentity ??
    ((holder: TopodLockRecord) =>
      compareTopodProcessIdentity(holder.pid, holder, {
        startedAtMs: hooks.startedAtMs ?? readTopodProcessStartedAtMs,
        incarnation: hooks.incarnation ?? readTopodProcessIncarnation,
        ownerUid: hooks.ownerUid,
        platform: hooks.platform
      }))
  const dataRootIsLocal = (): boolean =>
    (hooks.dataRootIsOnLocalDisk ?? topodDataRootIsOnLocalDisk)(dataRoot)
  const peerOf = (record: TopodLockRecord, role: JudgedRole) =>
    topodLockPeer(record, role === 'holder' ? lockPath : null)

  const judgedHere = (record: TopodLockRecord, role: JudgedRole): boolean => {
    const locality = topodLockHolderLocality(peerOf(record, role), self, dataRootIsLocal, platform)
    return (
      locality === 'local' || (locality === 'unknown' && !!hooks.reclaimConfirmed?.(record, role))
    )
  }
  // A WSL distro restarted on the same kernel leaves its old namespace's records behind.
  const namespaceEnded = (record: TopodLockRecord, role: JudgedRole): boolean =>
    topodLockHolderPidNamespaceEnded(peerOf(record, role), self, dataRootIsLocal, platform, {
      dataRootOnRootDevice: () => pathIsOnRootDevice(dataRoot),
      ...hooks
    })

  const unverifiableHolderError = (existing: TopodLockRecord, holder: TopodPeerMachine) =>
    topodLockHolderUnverifiableError({
      holder: `${describeLockHolder(existing)} (pid ${existing.pid}, started ${existing.acquiredAt})`,
      foreign: topodLockHolderLocality(holder, self, dataRootIsLocal, platform) === 'foreign',
      ...(topodPeerIsLiveCloneMachine(holder, self, dataRootIsLocal, platform)
        ? { cloneMachine: { role: hooks.role ?? 'topod' } }
        : {}),
      dataRoot,
      lockPath,
      hintRuntime:
        hooks.reclaimHintRuntime !== undefined
          ? hooks.reclaimHintRuntime
          : hooks.role === 'desktop'
            ? null
            : { execPath: process.execPath, entry: process.argv[1] }
    })

  return {
    recoveryOwnerExited: (owner: TopodLockRecord): boolean =>
      (judgedHere(owner, 'recovery-owner') &&
        (!isAlive(owner.pid) || holderIdentity(owner) === 'differs')) ||
      namespaceEnded(owner, 'recovery-owner'),

    /** Throws unless the holder is proven gone: one that lives or cannot be judged keeps its lock. */
    assertHolderGone: (existing: TopodLockRecord): void => {
      const holder = topodLockPeer(existing, lockPath)
      // A confirmed holder in another namespace is proven dead already; its PID means nothing in this one.
      const provenDead =
        isSameBootForeignLinuxPidNamespace(holder, self, platform) && judgedHere(existing, 'holder')
      if (provenDead || namespaceEnded(existing, 'holder')) {
        return
      }
      if (!judgedHere(existing, 'holder')) {
        // Foreign/unverifiable PIDs prove neither absence nor reuse here.
        throw unverifiableHolderError(existing, holder)
      }
      // Electron’s already-held lock proves other desktop instances absent despite PID reuse.
      const staleDesktopRecord = hooks.role === 'desktop' && existing.role === 'desktop'
      const verdict = staleDesktopRecord || !isAlive(existing.pid) ? null : holderIdentity(existing)
      if (verdict === 'unproven' && !existing.bootId) {
        throw possiblyReusedPidError(lockPath, existing, hooks.processName ?? readTopodProcessName)
      }
      if (verdict !== null && verdict !== 'differs') {
        throw new TopodInstanceLockError(
          'topod_instance_lock_held',
          `${describeLockHolder(existing)} (pid ${existing.pid}, started ` +
            `${existing.acquiredAt || 'unknown'}) already owns the data root ${dataRoot}. Stop it ` +
            'before starting another, or use a different TOPO_USER_DATA.'
        )
      }
    }
  }
}

function possiblyReusedPidError(
  lockPath: string,
  existing: TopodLockRecord,
  processName: (pid: number) => string | null
): TopodInstanceLockError {
  const name = processName(existing.pid)
  const holder = existing.role === 'desktop' ? 'the Topo desktop app' : 'topod'
  return new TopodInstanceLockError(
    'topod_instance_lock_held',
    `The topod instance lock at ${lockPath} names pid ${existing.pid}, which is still running ` +
      `(as ${name ? `"${name}"` : 'an unknown program'}). This lock, written by ${holder} at ` +
      `${existing.acquiredAt}, does not record which boot it came from, so Topo cannot tell ` +
      `whether that process is still ${holder} or an unrelated program that reused the PID. ` +
      `If you are sure ${holder} is not running for this data root, delete ${lockPath} and ` +
      'try again, or use a different TOPO_USER_DATA.'
  )
}

function garbledLockIsAbandoned(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > GARBLED_LOCK_GRACE_MS
  } catch {
    return false
  }
}
