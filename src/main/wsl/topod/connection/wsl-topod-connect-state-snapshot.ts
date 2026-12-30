/**
 * The connect snapshot of `topod-connect-state-snapshot`, plus topod's instance lock and the guest
 * identity of the pid it names, which WSL adoption checks before its fence.
 */
import type { TopodActivationRecord } from '../../../managed-server/activation/topod-activation-record'
import { topodActivationPath } from '../../../managed-server/activation/topod-activation-record-store'
import {
  topodActivationFenceLockDir,
  topodActivationTransactionPath
} from '../../../managed-server/activation/topod-activation-transaction'
import {
  createTopodConnectStateReader,
  topodConnectStateFromSections,
  topodConnectStateHints,
  parseTopodStateFileSection,
  readTopodStateFileSectionCommand,
  type TopodConnectStateSnapshot
} from '../../../managed-server/activation/topod-connect-state-snapshot'
import { probeInstallLockExistsCommand } from '../../../managed-server/install/remote-install-lock-commands'
import { TOPOD_LOCK_FILE_NAME } from '../../../topod/instance-lock/topod-instance-lock'
import {
  parseWslGuestIdentity,
  wslGuestIdentityShellCommand,
  type WslGuestIdentity
} from '../../execution/wsl-guest-process-identity'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import {
  joinRemotePath,
  type RemoteHostPlatform
} from '../../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__TOPO_WSL_CONNECT_STATE_END__'

/** The guest's identity read for the pid the lock named, so liveness needs no second exec. */
export type WslTopodLockHolderIdentity = { pid: number; guest: WslGuestIdentity }

export type WslTopodInstanceLockRead =
  | { state: 'absent' }
  | { state: 'present'; raw: string; holder?: WslTopodLockHolderIdentity }

export type WslTopodConnectStateSnapshot = TopodConnectStateSnapshot & {
  /** Null when the lock could not be read; the caller then reads it itself. */
  instanceLock: WslTopodInstanceLockRead | null
}

type SnapshotPaths = {
  activation: string
  transaction: string
  instanceLock: string
  fence: string
}

function snapshotPaths(host: RemoteHostPlatform, remoteHome: string, userDataDir: string) {
  return {
    activation: topodActivationPath(host, remoteHome),
    transaction: topodActivationTransactionPath(host, remoteHome),
    instanceLock: joinRemotePath(host, userDataDir, TOPOD_LOCK_FILE_NAME),
    fence: topodActivationFenceLockDir(host, remoteHome)
  }
}

export function wslTopodConnectStateCommand(
  host: RemoteHostPlatform,
  paths: SnapshotPaths
): string {
  const lock = quotePosixShell(paths.instanceLock)
  // The pid as digits only; the parser drops the identity unless it matches the parsed lock.
  const holderIdentity =
    `topo_lock_pid=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' ${lock} 2>/dev/null | head -n 1); ` +
    `if [ -n "$topo_lock_pid" ]; then printf 'PID %s\\n' "$topo_lock_pid"; ` +
    `${wslGuestIdentityShellCommand('"$topo_lock_pid"')}; else printf '%s' NONE; fi; ` +
    `printf '\\n%s\\n' ${SECTION_END}`
  return [
    readTopodStateFileSectionCommand(paths.activation, SECTION_END),
    readTopodStateFileSectionCommand(paths.transaction, SECTION_END),
    readTopodStateFileSectionCommand(paths.instanceLock, SECTION_END),
    holderIdentity,
    probeInstallLockExistsCommand(host, paths.fence)
  ].join('; ')
}

function withHolderIdentity(
  lock: { state: 'present'; raw: string },
  section: string
): WslTopodInstanceLockRead {
  const match = /^PID (\d+)\n([\s\S]*)$/.exec(section)
  if (!match) {
    return lock
  }
  const pid = Number(match[1])
  const guest = parseWslGuestIdentity(match[2] ?? '')
  return guest && Number.isSafeInteger(pid) ? { ...lock, holder: { pid, guest } } : lock
}

/** Null unless the output has exactly the shape the command prints. */
export function parseWslTopodConnectState(output: string): WslTopodConnectStateSnapshot | null {
  const parts = output.split(`\n${SECTION_END}\n`)
  if (parts.length !== 5) {
    return null
  }
  const state = topodConnectStateFromSections(parts[0] ?? '', parts[1] ?? '', parts[4])
  const instanceLock = parseTopodStateFileSection(parts[2] ?? '')
  if (!state || !instanceLock) {
    return null
  }
  return {
    ...state,
    instanceLock:
      instanceLock.state === 'unreadable'
        ? null
        : instanceLock.state === 'present'
          ? withHolderIdentity(instanceLock, parts[3] ?? '')
          : instanceLock
  }
}

export function createWslTopodConnectStateReader() {
  return createTopodConnectStateReader({
    command: (target) =>
      wslTopodConnectStateCommand(
        target.host,
        snapshotPaths(target.host, target.remoteHome, target.userDataDir)
      ),
    parse: parseWslTopodConnectState
  })
}

/** Later steps take the snapshot's hints only while the record it read is still the one acted on. */
export function wslTopodConnectStateHints(
  snapshot: WslTopodConnectStateSnapshot | null,
  snapshotRecord: TopodActivationRecord
) {
  const hints = topodConnectStateHints(snapshot, snapshotRecord)
  return {
    instanceLock: (record: TopodActivationRecord): WslTopodInstanceLockRead | undefined =>
      hints.current(record)?.instanceLock ?? undefined,
    deployPreRead: hints.deployPreRead
  }
}
