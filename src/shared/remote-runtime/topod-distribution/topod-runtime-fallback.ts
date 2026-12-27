import { isPlainRecord } from '../../validation/plain-record'

/** Which runtime a host's server may use: Bun until it fails, then the Node slot of the same Topo version. */
export const TOPOD_RUNTIME_FALLBACK_FILENAME = 'topod-runtime-fallback.json'

export const TOPOD_BUN_EARLY_EXIT_MS = 2 * 60_000
export const TOPOD_BUN_EARLY_EXIT_LIMIT = 2
export const TOPOD_BUN_CRASH_WINDOW_MS = 15 * 60_000
export const TOPOD_BUN_CRASH_LIMIT = 3

/** Both slots are installed, load-checked, and built from one Topo version. */
export type TopodRuntimePair = { bun: string; node: string; bunRuntime: string }

type TopodBunCrash = { bun: string; at: number; early: boolean }

export type TopodRuntimeFallbackState = {
  schemaVersion: 1
  /** The pairs of the serving and rollback builds, and a staged update's until it takes over. */
  pairs: TopodRuntimePair[]
  crashes: TopodBunCrash[]
  /** Holds until a person clears it or a build carries another Bun version. */
  failed: { bun: string; bunRuntime: string; reason: string; at: number } | null
  /** A desktop with Bun off moved the host off this build, so no desktop moves it back before the next one. */
  left?: string
}

export type TopodBunFailure =
  /** The host proved this build cannot serve: it failed its load or start check, or stopped answering. */
  { kind: 'conclusive'; reason: string } | { kind: 'crash'; reason: string; uptimeMs: number }

export function emptyTopodRuntimeFallbackState(): TopodRuntimeFallbackState {
  return { schemaVersion: 1, pairs: [], crashes: [], failed: null }
}

export function topodRuntimePairOf(
  state: TopodRuntimeFallbackState,
  bun: string | null
): TopodRuntimePair | null {
  return state.pairs.find((pair) => pair.bun === bun) ?? null
}

/** `kept` are the serving and rollback slots, so staging an update never leaves either without its way back. */
export function withTopodRuntimePair(
  state: TopodRuntimeFallbackState,
  pair: TopodRuntimePair,
  kept: readonly (string | null)[]
): TopodRuntimeFallbackState {
  const pairs = state.pairs.filter(({ bun }) => kept.includes(bun) && bun !== pair.bun)
  return { ...state, pairs: [...pairs, pair] }
}

export function mayRunTopodOnBun(state: TopodRuntimeFallbackState, bunRuntime: string): boolean {
  return state.failed === null || state.failed.bunRuntime !== bunRuntime
}

/** Whether a desktop may move the host to this build. A server already on it runs on, and may still fall back. */
export function mayMoveTopodToBun(
  state: TopodRuntimeFallbackState,
  offer: Pick<TopodRuntimePair, 'bun' | 'bunRuntime'>
): boolean {
  return state.left !== offer.bun && mayRunTopodOnBun(state, offer.bunRuntime)
}

/** The slot to run in place of `active`; the same answer however often a switch is interrupted. */
export function topodSlotToRun(state: TopodRuntimeFallbackState, active: string): string {
  const pair = topodRuntimePairOf(state, active)
  return pair && !mayRunTopodOnBun(state, pair.bunRuntime) ? pair.node : active
}

/** A failed start's message ends with the server's log, which does not belong in this record. */
const headline = (reason: string): string => reason.split('\n', 1)[0].slice(0, 500)

/** Unchanged for a slot with no Node partner: there would be nothing to switch to. */
export function recordTopodBunFailure(
  state: TopodRuntimeFallbackState,
  bun: string,
  failure: TopodBunFailure,
  now: number
): TopodRuntimeFallbackState {
  const pair = topodRuntimePairOf(state, bun)
  if (!pair || !mayRunTopodOnBun(state, pair.bunRuntime)) {
    return state
  }
  const crashes =
    failure.kind === 'crash'
      ? [
          ...state.crashes.filter(
            (crash) =>
              crash.bun === bun && crash.at <= now && now - crash.at < TOPOD_BUN_CRASH_WINDOW_MS
          ),
          { bun, at: now, early: failure.uptimeMs < TOPOD_BUN_EARLY_EXIT_MS }
        ]
      : []
  const failed =
    failure.kind === 'conclusive' ||
    crashes.length >= TOPOD_BUN_CRASH_LIMIT ||
    crashes.filter(({ early }) => early).length >= TOPOD_BUN_EARLY_EXIT_LIMIT
  return failed
    ? {
        ...state,
        crashes: [],
        failed: { bun, bunRuntime: pair.bunRuntime, reason: headline(failure.reason), at: now }
      }
    : { ...state, crashes }
}

const VERSION = /^\d+\.\d+\.\d+\+[a-f0-9]{12}$/u
const isVersion = (value: unknown): value is string =>
  typeof value === 'string' && VERSION.test(value)

/** Null for damage or a newer schema: the host then keeps the slot it has and is never moved to Bun. */
export function parseTopodRuntimeFallbackState(raw: string): TopodRuntimeFallbackState | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (
    !isPlainRecord(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.pairs) ||
    !Array.isArray(value.crashes)
  ) {
    return null
  }
  const pairs = value.pairs.flatMap((pair): TopodRuntimePair[] =>
    isPlainRecord(pair) &&
    isVersion(pair.bun) &&
    isVersion(pair.node) &&
    typeof pair.bunRuntime === 'string'
      ? [{ bun: pair.bun, node: pair.node, bunRuntime: pair.bunRuntime }]
      : []
  )
  const crashes = value.crashes.flatMap((crash): TopodBunCrash[] =>
    isPlainRecord(crash) &&
    isVersion(crash.bun) &&
    typeof crash.at === 'number' &&
    typeof crash.early === 'boolean'
      ? [{ bun: crash.bun, at: crash.at, early: crash.early }]
      : []
  )
  // A dropped entry could hide a crash or a way back, so any damage counts as unreadable.
  if (pairs.length !== value.pairs.length || crashes.length !== value.crashes.length) {
    return null
  }
  const { failed } = value
  // A damaged mark is dropped rather than refused: it must never cost the host its way back to Node.
  const left = isVersion(value.left) ? { left: value.left } : {}
  if (failed === null) {
    return { schemaVersion: 1, pairs, crashes, failed, ...left }
  }
  if (
    !isPlainRecord(failed) ||
    !isVersion(failed.bun) ||
    typeof failed.bunRuntime !== 'string' ||
    typeof failed.reason !== 'string' ||
    typeof failed.at !== 'number'
  ) {
    return null
  }
  const { bun, bunRuntime, reason, at } = failed
  return { schemaVersion: 1, pairs, crashes, failed: { bun, bunRuntime, reason, at }, ...left }
}
