/**
 * One read of the activation state a connect checks before its fence: the activation record, the
 * transaction journal and the activation fence. Each consumer takes it only as a hint that lets it
 * skip a read whose answer would let it continue unchanged; anything else, and every fenced
 * decision, still reads the host.
 */
import {
  emptyTopodActivationRecord,
  parseTopodActivationRecord,
  type TopodActivationReadResult,
  type TopodActivationRecord
} from './topod-activation-record'
import { topodActivationPath, readTopodActivationRecord } from './topod-activation-record-store'
import {
  topodActivationFenceLockDir,
  topodActivationTransactionPath
} from './topod-activation-transaction'
import { execTopodRemote } from '../install/topod-remote-runtime-control'
import {
  isSshExecTimeout,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { probeInstallLockExistsCommand } from '../install/remote-install-lock-commands'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import type { TopodHostTransport } from '../install/topod-host-transport'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

// The record stores' own caps; a larger file reads as unreadable, as theirs does.
const RECORD_MAX_BYTES = 64 * 1024
const SECTION_END = '__TOPO_CONNECT_STATE_END__'

export type TopodConnectStateSnapshot = {
  activation: TopodActivationReadResult
  transactionAbsent: boolean
  fenceOpen: boolean
}

export type TopodConnectStateTarget = {
  conn: TopodHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  remoteHome: string
  userDataDir: string
}

type StateFileSection =
  | { state: 'absent' }
  | { state: 'present'; raw: string }
  | { state: 'unreadable' }

/** Exact bytes, so a damaged file fails its parser; a read cut short fails the whole command. */
export function readTopodStateFileSectionCommand(path: string, sectionEnd: string): string {
  const file = quotePosixShell(path)
  return (
    `if [ ! -e ${file} ] && [ ! -L ${file} ]; then printf '%s' ABSENT; ` +
    `elif [ -f ${file} ] && size=$(wc -c < ${file}) && [ "$size" -le ${RECORD_MAX_BYTES} ]; ` +
    `then printf 'PRESENT\\n'; cat ${file} || exit 65; else printf '%s' UNREADABLE; fi; ` +
    `printf '\\n%s\\n' ${sectionEnd}`
  )
}

export function parseTopodStateFileSection(text: string): StateFileSection | null {
  if (text === 'ABSENT') {
    return { state: 'absent' }
  }
  if (text === 'UNREADABLE') {
    return { state: 'unreadable' }
  }
  return text.startsWith('PRESENT\n') ? { state: 'present', raw: text.slice(8) } : null
}

/** Null unless the record and journal sections parse and the fence answered LOCKED or OPEN. */
export function topodConnectStateFromSections(
  activationText: string,
  transactionText: string,
  fenceText: string | undefined
): TopodConnectStateSnapshot | null {
  const activation = parseTopodStateFileSection(activationText)
  const transaction = parseTopodStateFileSection(transactionText)
  const fence = fenceText?.trim()
  if (!activation || !transaction || (fence !== 'LOCKED' && fence !== 'OPEN')) {
    return null
  }
  return {
    activation:
      activation.state === 'unreadable'
        ? { state: 'unreadable', reason: 'the connect snapshot could not read it' }
        : parseTopodActivationRecord(activation.state === 'present' ? activation.raw : null),
    transactionAbsent: transaction.state === 'absent',
    fenceOpen: fence === 'OPEN'
  }
}

export function topodConnectStateCommand(host: RemoteHostPlatform, remoteHome: string): string {
  return [
    readTopodStateFileSectionCommand(topodActivationPath(host, remoteHome), SECTION_END),
    readTopodStateFileSectionCommand(topodActivationTransactionPath(host, remoteHome), SECTION_END),
    probeInstallLockExistsCommand(host, topodActivationFenceLockDir(host, remoteHome))
  ].join('; ')
}

export function parseTopodConnectState(output: string): TopodConnectStateSnapshot | null {
  const parts = output.split(`\n${SECTION_END}\n`)
  return parts.length === 3
    ? topodConnectStateFromSections(parts[0] ?? '', parts[1] ?? '', parts[2])
    : null
}

export type TopodConnectStateRead<S extends TopodConnectStateSnapshot> = {
  command: (target: TopodConnectStateTarget) => string
  parse: (output: string) => S | null
}

export const TOPOD_CONNECT_STATE_READ: TopodConnectStateRead<TopodConnectStateSnapshot> = {
  command: (target) => topodConnectStateCommand(target.host, target.remoteHome),
  parse: parseTopodConnectState
}

/**
 * Reads the activation record through the snapshot, keeping the snapshot for later hints. Falls
 * back to the plain record read (which fails closed on an unreadable record) when it can't answer.
 */
export function createTopodConnectStateReader<S extends TopodConnectStateSnapshot>(
  read: TopodConnectStateRead<S>
) {
  let snapshot: S | null = null
  return {
    // No hints when the record came from the fallback read rather than the snapshot.
    snapshot: (): S | null => (snapshot?.activation.state === 'unreadable' ? null : snapshot),
    readActivationRecord: async (
      target: TopodConnectStateTarget
    ): Promise<TopodActivationRecord> => {
      if (!isWindowsRemoteHost(target.host)) {
        try {
          snapshot = read.parse(await execTopodRemote(target, read.command(target)))
        } catch (error) {
          // A host that stopped answering would only make the per-file reads time out too.
          if (isSshExecTimeout(error) || isUnconfirmedSshCommandTermination(error)) {
            throw error
          }
          target.signal?.throwIfAborted()
          snapshot = null
        }
      }
      const activation = snapshot?.activation
      if (activation?.state === 'ok') {
        return activation.record
      }
      return activation?.state === 'absent'
        ? emptyTopodActivationRecord()
        : readTopodActivationRecord(target)
    }
  }
}

/** Later steps take the snapshot's hints only while the record it read is still the one acted on. */
export function topodConnectStateHints<S extends TopodConnectStateSnapshot>(
  snapshot: S | null,
  snapshotRecord: TopodActivationRecord
) {
  const current = (record: TopodActivationRecord): S | null =>
    record === snapshotRecord ? snapshot : null
  return {
    current,
    deployPreRead: (record: TopodActivationRecord) => {
      const fresh = current(record)
      return fresh ? { preRead: { record, fenceOpen: fresh.fenceOpen } } : {}
    }
  }
}
