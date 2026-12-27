/** The host's own memory of which runtime its server may use, so every client and supervisor agrees. */
import {
  emptyTopodRuntimeFallbackState,
  mayMoveTopodToBun,
  TOPOD_RUNTIME_FALLBACK_FILENAME,
  topodRuntimePairOf,
  topodSlotToRun,
  parseTopodRuntimeFallbackState,
  recordTopodBunFailure,
  withTopodRuntimePair,
  type TopodBunFailure,
  type TopodRuntimeFallbackState,
  type TopodRuntimePair
} from '../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  readBoundedTopodRemoteRecord,
  writeAtomicTopodRemoteRecord
} from '../install/topod-remote-record-file'
import type { TopodRemoteExecTarget } from '../install/topod-remote-runtime-control'
import { withNodeFallbackVersion, type TopodActivationRecord } from './topod-activation-record'
import {
  readTopodActivationRecordStrict,
  writeTopodActivationRecord
} from './topod-activation-record-store'

/** How the bounded reader reports a file it will not return. */
const UNREADABLE_RECORD_EXIT = 65
const MAX_STATE_BYTES = 64 * 1024

type FallbackTarget = TopodRemoteExecTarget & { remoteHome: string }

function statePath(target: FallbackTarget): string {
  return joinRemotePath(
    target.host,
    target.remoteHome,
    RELAY_REMOTE_DIR,
    TOPOD_RUNTIME_FALLBACK_FILENAME
  )
}

/** Null when the file is damaged or newer than this build; absent means Bun never ran here. Linux only. */
export async function readTopodRuntimeFallbackState(
  target: FallbackTarget
): Promise<TopodRuntimeFallbackState | null> {
  if (target.host.os !== 'linux') {
    return emptyTopodRuntimeFallbackState()
  }
  let read
  try {
    read = await readBoundedTopodRemoteRecord(target, statePath(target), MAX_STATE_BYTES)
  } catch (error) {
    // Only the host's own refusal, such as an oversized file, says the record itself is unusable.
    if (isSshCommandExitError(error) && error.exitCode === UNREADABLE_RECORD_EXIT) {
      return null
    }
    throw error
  }
  return read.state === 'absent'
    ? emptyTopodRuntimeFallbackState()
    : parseTopodRuntimeFallbackState(read.raw)
}

function writeState(target: FallbackTarget, state: TopodRuntimeFallbackState): Promise<void> {
  return writeAtomicTopodRemoteRecord(
    target,
    statePath(target),
    `${JSON.stringify(state, null, 2)}\n`
  )
}

/** Under the activation fence, once the Node slot passed its load check here. False when this host must stay off that Bun. */
export async function recordTopodRuntimePair(
  target: FallbackTarget,
  pair: TopodRuntimePair
): Promise<boolean> {
  const record = await readTopodActivationRecordStrict(target)
  const state = await readTopodRuntimeFallbackState(target)
  // Read again here: another desktop may have seen this Bun fail while the slots were uploading.
  if (!state || !mayMoveTopodToBun(state, pair)) {
    return false
  }
  await writeState(target, withTopodRuntimePair(state, pair, [record.active, record.previous]))
  return true
}

/** Under the activation fence, before a desktop with Bun off moves the host to Node. */
export async function noteTopodLeavesBun(target: FallbackTarget, bun: string): Promise<void> {
  const state = await readTopodRuntimeFallbackState(target)
  if (state && state.left !== bun) {
    await writeState(target, { ...state, left: bun })
  }
}

/** Returns the state to act on even when it could not be saved: a full disk must not keep a broken build. */
export async function noteTopodBunFailure(
  target: FallbackTarget,
  bun: string,
  failure: TopodBunFailure,
  onUnsaved: (error: unknown) => void,
  /** What this run could not save earlier, so its crashes still add up on a full disk. */
  unsaved: Pick<TopodRuntimeFallbackState, 'crashes' | 'failed'> | null = null,
  now = Date.now()
): Promise<{ state: TopodRuntimeFallbackState; leavesBun: boolean } | null> {
  const read = await readTopodRuntimeFallbackState(target)
  const before =
    read && unsaved ? { ...read, crashes: unsaved.crashes, failed: unsaved.failed } : read
  if (!before || !topodRuntimePairOf(before, bun)) {
    return null
  }
  const state = recordTopodBunFailure(before, bun, failure, now)
  if (state !== before) {
    await writeState(target, state).catch(onUnsaved)
  }
  return { state, leavesBun: state.failed !== before.failed }
}

/** Under the activation fence, with the Bun server proven stopped. Null when this slot is not to be replaced. */
export async function moveTopodRecordToNode(
  target: FallbackTarget,
  state: TopodRuntimeFallbackState,
  bun: string,
  now = new Date()
): Promise<TopodActivationRecord | null> {
  const record = await readTopodActivationRecordStrict(target)
  const node = topodSlotToRun(state, bun)
  if (record.active !== bun || node === bun) {
    return null
  }
  const moved = withNodeFallbackVersion(record, node, now)
  await writeTopodActivationRecord(target, moved)
  return moved
}

/**
 * Slots the record cannot name: the Node partner a failing Bun server needs at once, and the Bun server
 * installed beside the serving Node one, which would otherwise be uploaded again. Null keeps every slot.
 */
export async function topodRuntimePartnerPins(
  target: FallbackTarget,
  record: Pick<TopodActivationRecord, 'active' | 'previous'>
): Promise<string[] | null> {
  const state = await readTopodRuntimeFallbackState(target)
  return (
    state?.pairs.flatMap((pair) =>
      pair.bun === record.active || pair.bun === record.previous
        ? [pair.node]
        : pair.node === record.active && mayMoveTopodToBun(state, pair)
          ? [pair.bun]
          : []
    ) ?? null
  )
}
