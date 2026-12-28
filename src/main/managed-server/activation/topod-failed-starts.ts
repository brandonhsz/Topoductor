/** The host's own count of updates whose server never became ready, so no desktop keeps restarting a build that cannot run there. */
import { errorMessage } from '#shared/errors/error-message'
import { topodRuntimePairOf } from '#shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { isPlainRecord } from '#shared/validation/plain-record'
import { removeRemoteFileCommand } from '../../ssh/remote-exec/ssh-remote-commands'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { topodRemoteBaseDir, topodWindowsHostOpCommand } from '../install/topod-remote-windows-node'
import {
  readBoundedTopodRemoteRecord,
  writeAtomicTopodRemoteRecord
} from '../install/topod-remote-record-file'
import {
  execTopodRemote,
  type TopodRemoteExecTarget
} from '../install/topod-remote-runtime-control'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  readTopodActivationRecord,
  writeTopodActivationRecord
} from './topod-activation-record-store'
import { readTopodRuntimeFallbackState } from './topod-runtime-fallback-store'

const FAILED_STARTS_FILENAME = 'topod-failed-starts.json'
const FAILED_START_LIMIT = 2
const MAX_BYTES = 64 * 1024
const MAX_HELD_BACK = 8

type FailedStartsTarget = TopodRemoteExecTarget & { remoteHome: string }

type TopodFailedStarts = {
  schemaVersion: 1
  build: string
  count: number
  lastTransactionId: string
  reason: string
  at: number
  /** Builds no connect starts by itself: the activation record has room for only one. */
  heldBack: string[]
}

export type TopodFailedStartNote = { transactionId: string; build: string; reason: string }

const filePath = (target: FailedStartsTarget): string =>
  joinRemotePath(target.host, target.remoteHome, RELAY_REMOTE_DIR, FAILED_STARTS_FILENAME)

/** Null when absent, damaged or newer than this build. */
async function readFailedStarts(target: FailedStartsTarget): Promise<TopodFailedStarts | null> {
  const read = await readBoundedTopodRemoteRecord(target, filePath(target), MAX_BYTES)
  return read.state === 'absent' ? null : parseFailedStarts(read.raw)
}

function parseFailedStarts(raw: string): TopodFailedStarts | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !isPlainRecord(value) ||
    value.schemaVersion !== 1 ||
    typeof value.build !== 'string' ||
    typeof value.count !== 'number' ||
    typeof value.lastTransactionId !== 'string' ||
    typeof value.reason !== 'string' ||
    typeof value.at !== 'number' ||
    !Array.isArray(value.heldBack)
  ) {
    return null
  }
  const { build, count, lastTransactionId, reason, at } = value
  const heldBack = value.heldBack.filter((entry): entry is string => typeof entry === 'string')
  return { schemaVersion: 1, build, count, lastTransactionId, reason, at, heldBack }
}

/** Under the activation fence, once the previous server is back. Best effort: an update's outcome must not depend on it. */
export async function noteTopodFailedStart(
  target: FailedStartsTarget,
  { transactionId, build, reason }: TopodFailedStartNote,
  now = Date.now()
): Promise<void> {
  try {
    const runtime = await readTopodRuntimeFallbackState(target)
    // A Bun build falls back to its Node partner after one failure, on its own record.
    if (runtime && topodRuntimePairOf(runtime, build)) {
      return
    }
    const before = await readFailedStarts(target)
    // A lost app's recovery sees the update that app may already have counted.
    const counted = before?.build === build && before.lastTransactionId === transactionId
    const count = (before?.build === build ? before.count : 0) + (counted ? 0 : 1)
    const holds = count >= FAILED_START_LIMIT
    const record = await readTopodActivationRecord(target)
    const heldBack = new Set(before?.heldBack)
    if (holds) {
      for (const held of [record.rolledBackFrom, build]) {
        if (held) {
          heldBack.delete(held)
          heldBack.add(held)
        }
      }
    }
    const state: TopodFailedStarts = {
      schemaVersion: 1,
      build,
      count,
      lastTransactionId: transactionId,
      reason: reason.split('\n', 1)[0].slice(0, 500),
      at: now,
      heldBack: [...heldBack].slice(-MAX_HELD_BACK)
    }
    await writeAtomicTopodRemoteRecord(
      target,
      filePath(target),
      `${JSON.stringify(state, null, 2)}\n`
    )
    // Older apps read only this mark.
    if (holds && record.rolledBackFrom !== build) {
      await writeTopodActivationRecord(target, { ...record, rolledBackFrom: build })
    }
  } catch (error) {
    console.warn(`[topod] Could not count a failed server start: ${errorMessage(error)}`)
  }
}

/** Once a build is active: whatever failed before it no longer matters. */
export async function clearTopodFailedStarts(target: FailedStartsTarget): Promise<void> {
  const path = filePath(target)
  await execTopodRemote(
    target,
    isWindowsRemoteHost(target.host)
      ? topodWindowsHostOpCommand(
          target.host,
          topodRemoteBaseDir(target.host, target.remoteHome),
          'remove-file',
          [path]
        )
      : removeRemoteFileCommand(target.host, path)
  ).catch((error: unknown) =>
    console.warn(`[topod] Could not clear the failed server starts: ${errorMessage(error)}`)
  )
}

export type TopodHeldBuild = { held: 'start-failed'; reason: string } | { held: 'rolled-back' }

/** Null when a connect may start this build, also when the host's count cannot be read. */
export async function readTopodHeldBuild(
  target: FailedStartsTarget,
  build: string
): Promise<TopodHeldBuild | null> {
  const state = await readFailedStarts(target).catch(() => null)
  if (!state?.heldBack.includes(build)) {
    return null
  }
  return state.build === build
    ? { held: 'start-failed', reason: state.reason }
    : { held: 'rolled-back' }
}
