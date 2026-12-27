import { isPlainRecord } from '../../validation/plain-record'

/** Beside the slots: whether a Bun server here also runs its terminals on Bun. Absent means Node. */
export const TOPOD_BUN_DAEMON_SWITCH_FILENAME = 'topod-bun-daemon.json'
/** Beside the slots, written by the server: the Bun build whose terminal daemon failed on this host. */
export const TOPOD_BUN_DAEMON_FAILURE_FILENAME = 'topod-bun-daemon-failure.json'

export const TOPOD_BUN_DAEMON_ON = `${JSON.stringify({ schemaVersion: 1, enabled: true })}\n`

export const TOPOD_BUN_DAEMON_FAILURE_REASONS = ['start_failed', 'crashed', 'hung'] as const
export type TopodBunDaemonFailureReason = (typeof TOPOD_BUN_DAEMON_FAILURE_REASONS)[number]

export type TopodBunDaemonFailure = {
  schemaVersion: 1
  bun: string
  reason: TopodBunDaemonFailureReason
  at: number
}

function parseRecord(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw)
    return isPlainRecord(value) && value.schemaVersion === 1 ? value : null
  } catch {
    return null
  }
}

export function isTopodBunDaemonOn(raw: string): boolean {
  return parseRecord(raw)?.enabled === true
}

/** Null for damage, which the server treats as a failure: it cannot tell which build failed. */
export function parseTopodBunDaemonFailure(raw: string): TopodBunDaemonFailure | null {
  const value = parseRecord(raw)
  const reason = TOPOD_BUN_DAEMON_FAILURE_REASONS.find((known) => known === value?.reason)
  return value && reason && typeof value.bun === 'string' && typeof value.at === 'number'
    ? { schemaVersion: 1, bun: value.bun, reason, at: value.at }
    : null
}
