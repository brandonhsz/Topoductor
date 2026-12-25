import { envMs } from '../http/env-duration'

// Clients read pausedForMs up to 120 s (account-devices-cloud-contract.ts).
const MAX_PAUSE_MS = 120_000
// A device counts as online this long past the pause it was given, for the trip and a slow poll.
const ONLINE_MARGIN_MS = 30_000

export type AccountDevicePollPacing = {
  holdMs: number
  pauseMs: number
  /** While the device waits for a host's offer it asked for. */
  awaitingPauseMs: number
}

/** Answers at once by default: a held function is billed for every second it waits. */
export function accountDevicePollPacing(
  env: NodeJS.ProcessEnv = process.env
): AccountDevicePollPacing {
  return {
    holdMs: envMs(env.TOPO_ACCOUNT_DEVICES_POLL_HOLD_MS, 0, 25_000),
    pauseMs: envMs(env.TOPO_ACCOUNT_DEVICES_POLL_PAUSE_MS, 60_000, MAX_PAUSE_MS),
    awaitingPauseMs: envMs(env.TOPO_ACCOUNT_DEVICES_POLL_AWAITING_PAUSE_MS, 5_000, MAX_PAUSE_MS)
  }
}

/** How long after its last poll a device still counts as online: longer than the pause it is given. */
export function accountDeviceOnlineMs(env: NodeJS.ProcessEnv = process.env): number {
  const { holdMs, pauseMs } = accountDevicePollPacing(env)
  return holdMs + pauseMs + ONLINE_MARGIN_MS
}
