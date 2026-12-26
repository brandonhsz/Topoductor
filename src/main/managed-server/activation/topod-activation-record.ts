// Keep activation identity, rollback target and state snapshot outside version directories so GC cannot erase recovery metadata.
import {
  remoteInstallDirName,
  remoteInstallVersionDirRegex,
  TOPOD_INSTALL_MODEL
} from '../install/remote-install-model'
import { errorMessage } from '../../../shared/errors/error-message'

export const TOPOD_ACTIVATION_FILENAME = 'topod-active.json'
export const TOPOD_ACTIVATION_SCHEMA_VERSION = 1

export const TOPOD_STATE_SNAPSHOT_DIR = 'topod-state-snapshots'

export type TopodStateSnapshot = {
  dirName: string
  /** Activation this snapshot precedes. */
  takenBeforeVersion: string
  /** Build that produced this state and can read it during rollback. */
  readableByVersion: string | null
  takenAt: string
}

export type TopodActivationRecord = {
  schemaVersion: typeof TOPOD_ACTIVATION_SCHEMA_VERSION
  /** Content-hashed install version; null before activation or after decommission. */
  active: string | null
  /** Rollback target, pinned against GC. */
  previous: string | null
  activatedAt: string | null
  snapshot: TopodStateSnapshot | null
  /** Optional app provenance; older builds omit it, so mixed-version readers must tolerate absence. */
  activeAppVersion?: string
  previousAppVersion?: string
  /** Explicit rollback suppresses reconnect auto-reactivation of this build. */
  rolledBackFrom?: string
  /** The base tarball a first standalone cutover replaced; `previous` is null for it. */
  previousBase?: TopodBaseIdentity
}

export type TopodBaseIdentity = { topodVersion: string; buildHash: string }

export function emptyTopodActivationRecord(): TopodActivationRecord {
  return {
    schemaVersion: TOPOD_ACTIVATION_SCHEMA_VERSION,
    active: null,
    previous: null,
    activatedAt: null,
    snapshot: null
  }
}

/** Distinguish absent from unreadable so older clients cannot deploy over records they cannot interpret. */
export type TopodActivationReadResult =
  | { state: 'absent' }
  | { state: 'ok'; record: TopodActivationRecord }
  | { state: 'unreadable'; reason: string }

export function parseTopodActivationRecord(raw: string | null): TopodActivationReadResult {
  if (raw === null || raw.trim() === '') {
    return { state: 'absent' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {
      state: 'unreadable',
      reason: `activation record is not JSON: ${errorMessage(error)}`
    }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { state: 'unreadable', reason: 'activation record is not an object' }
  }
  const record = parsed as Partial<TopodActivationRecord>
  if (record.schemaVersion !== TOPOD_ACTIVATION_SCHEMA_VERSION) {
    return {
      state: 'unreadable',
      reason:
        `activation record schemaVersion ${String(record.schemaVersion)} is not ` +
        `${TOPOD_ACTIVATION_SCHEMA_VERSION}; this client cannot safely interpret it`
    }
  }
  return {
    state: 'ok',
    record: {
      schemaVersion: TOPOD_ACTIVATION_SCHEMA_VERSION,
      active: typeof record.active === 'string' ? record.active : null,
      previous: typeof record.previous === 'string' ? record.previous : null,
      activatedAt: typeof record.activatedAt === 'string' ? record.activatedAt : null,
      snapshot: parseSnapshot(record.snapshot),
      ...(typeof record.activeAppVersion === 'string'
        ? { activeAppVersion: record.activeAppVersion }
        : {}),
      ...(typeof record.previousAppVersion === 'string'
        ? { previousAppVersion: record.previousAppVersion }
        : {}),
      ...(typeof record.rolledBackFrom === 'string'
        ? { rolledBackFrom: record.rolledBackFrom }
        : {}),
      ...parsePreviousBase(record.previousBase)
    }
  }
}

function parsePreviousBase(value: unknown): Pick<TopodActivationRecord, 'previousBase'> {
  if (typeof value !== 'object' || value === null) {
    return {}
  }
  const { topodVersion, buildHash }: Partial<Record<keyof TopodBaseIdentity, unknown>> = value
  return typeof topodVersion === 'string' && typeof buildHash === 'string'
    ? { previousBase: { topodVersion, buildHash } }
    : {}
}

/** Boot reads the record strictly: a blank file or an `active` that is neither a version nor null is damage, never "nothing active". */
export function parseTopodActivationRecordStrict(raw: string): TopodActivationReadResult {
  if (raw.trim() === '') {
    return { state: 'unreadable', reason: 'activation record is empty' }
  }
  const parsed = parseTopodActivationRecord(raw)
  if (parsed.state !== 'ok') {
    return parsed
  }
  const written: { active?: unknown } = JSON.parse(raw)
  const { active } = written
  return active === null ||
    (typeof active === 'string' &&
      remoteInstallVersionDirRegex(TOPOD_INSTALL_MODEL).test(
        remoteInstallDirName(TOPOD_INSTALL_MODEL, active)
      ))
    ? parsed
    : { state: 'unreadable', reason: 'activation record `active` is neither a version nor null' }
}

function parseSnapshot(value: unknown): TopodStateSnapshot | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const snapshot = value as Partial<TopodStateSnapshot>
  if (typeof snapshot.dirName !== 'string' || typeof snapshot.takenBeforeVersion !== 'string') {
    return null
  }
  return {
    dirName: snapshot.dirName,
    takenBeforeVersion: snapshot.takenBeforeVersion,
    readableByVersion:
      typeof snapshot.readableByVersion === 'string' ? snapshot.readableByVersion : null,
    takenAt: typeof snapshot.takenAt === 'string' ? snapshot.takenAt : ''
  }
}

/** Omit advisory fields dropped by older peers so their journals still match the committed core record. */
export function coreTopodActivationRecord(record: TopodActivationRecord): TopodActivationRecord {
  const {
    activeAppVersion: _app,
    previousAppVersion: _prev,
    rolledBackFrom: _held,
    previousBase: _base,
    ...core
  } = record
  return core
}

export function serializeTopodActivationRecord(record: TopodActivationRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`
}

export function withActivatedVersion(
  record: TopodActivationRecord,
  version: string,
  snapshot: TopodStateSnapshot | null,
  now: Date,
  appVersion?: string,
  /** Standalone first cutover only: the base tarball this activation replaces. */
  replacedBase?: TopodBaseIdentity
): TopodActivationRecord {
  const same = record.active === version
  const previousBase = same ? record.previousBase : replacedBase
  // A decommissioned record can retain app provenance without naming an active predecessor.
  const previousAppVersion = same
    ? record.previousAppVersion
    : record.active
      ? record.activeAppVersion
      : undefined
  return {
    schemaVersion: TOPOD_ACTIVATION_SCHEMA_VERSION,
    active: version,
    // Re-activating identical bytes must preserve the existing rollback target.
    previous: same ? record.previous : record.active,
    activatedAt: now.toISOString(),
    snapshot: same ? record.snapshot : snapshot,
    ...(appVersion ? { activeAppVersion: appVersion } : {}),
    ...(previousAppVersion ? { previousAppVersion } : {}),
    ...(previousBase ? { previousBase } : {})
  }
}

export function withRolledBackVersion(
  record: TopodActivationRecord,
  now: Date
): TopodActivationRecord {
  return {
    schemaVersion: TOPOD_ACTIVATION_SCHEMA_VERSION,
    active: record.previous,
    // Rolling back must not offer the failed build as the next rollback target.
    previous: null,
    activatedAt: now.toISOString(),
    // Restoring consumes the snapshot taken before the outgoing build ran.
    snapshot: null,
    ...(record.previousAppVersion ? { activeAppVersion: record.previousAppVersion } : {}),
    ...(record.active ? { rolledBackFrom: record.active } : {})
  }
}

/** Same Topo version and profile format, so the older rollback target and its snapshot stay valid. */
export function withNodeFallbackVersion(
  record: TopodActivationRecord,
  node: string,
  now: Date
): TopodActivationRecord {
  return {
    ...record,
    active: node,
    activatedAt: now.toISOString(),
    ...(record.active ? { rolledBackFrom: record.active } : {})
  }
}

export function withDeactivatedVersion(record: TopodActivationRecord): TopodActivationRecord {
  return {
    schemaVersion: TOPOD_ACTIVATION_SCHEMA_VERSION,
    active: null,
    // Pin the stopped build for redeploy and any daemon still using its entry.
    previous: record.active,
    activatedAt: null,
    snapshot: null
  }
}

/** Commit-only provenance; never journal it because released peers compare core-only stop records byte for byte. */
export function withDeactivatedVersionCommitted(
  record: TopodActivationRecord
): TopodActivationRecord {
  return {
    ...withDeactivatedVersion(record),
    // Newer state may survive decommission; preserve provenance so older planners still refuse it.
    ...(record.activeAppVersion ? { activeAppVersion: record.activeAppVersion } : {}),
    ...(record.rolledBackFrom ? { rolledBackFrom: record.rolledBackFrom } : {})
  }
}

/** Pin rollback bytes and any outgoing bundle still serving a live daemon. */
export function topodGcPinnedDirNames(
  record: TopodActivationRecord,
  daemonEntryVersion?: string | null
): string[] {
  return topodInstallDirNames([record.active, record.previous, daemonEntryVersion])
}

export function topodInstallDirNames(versions: readonly (string | null | undefined)[]): string[] {
  const named = versions.filter((v): v is string => typeof v === 'string' && v.length > 0)
  return [...new Set(named)].map((version) => remoteInstallDirName(TOPOD_INSTALL_MODEL, version))
}
