import { WEBHOOK_RUN_CAPS } from '@topo-cloud/connector-contract'

// This cloud's webhook limits; the caps' wording on the desktop (webhook-hooks.ts MINT_REFUSALS) matches.
export const WEBHOOK_LIMITS = {
  maxHooksPerAccount: 100,
  maxHooksPerHost: 50,
  maxMintsPerHour: 20,
  // Runs started (and calls admitted) per rolling hour.
  hookRunsPerHour: WEBHOOK_RUN_CAPS.hookDefault,
  accountRunsPerHour: WEBHOOK_RUN_CAPS.account,
  // A rotated key keeps working this long, unless the rotation stops it now.
  previousKeyOverlapMs: 24 * 60 * 60 * 1000,
  // The scrubbed body kept for the host to fetch; filters ran on the whole of it first.
  maxStoredBodyBytes: 256 * 1024,
  // Envelopes are kept this long, calls' rows (the history the card lists) longer.
  envelopeRetentionMs: 7 * 24 * 60 * 60 * 1000,
  callRetentionMs: 30 * 24 * 60 * 60 * 1000,
  // A repeated delivery id from the sender within this is a duplicate.
  dedupeWindowMs: 24 * 60 * 60 * 1000,
  // A signed timestamp may be this far from now.
  signatureToleranceMs: 5 * 60 * 1000,
  // A trigger delivery waits at least this long for its machine, even at grace 0.
  minTriggerWaitMs: 5 * 60 * 1000,
  // A pending hook whose rule no hello lists after this, or an orphan this old, is let go.
  pendingRuleWaitMs: 10 * 60 * 1000,
  orphanRetentionMs: 24 * 60 * 60 * 1000,
  tombstoneRetentionMs: 30 * 24 * 60 * 60 * 1000,
  maxCallRows: 50
} as const

/** A hook's own rolling hour is hookRunsPerHour; the account's is shared by its hooks. */
export const HOUR_MS = 60 * 60 * 1000
export const MINUTE_MS = 60 * 1000
