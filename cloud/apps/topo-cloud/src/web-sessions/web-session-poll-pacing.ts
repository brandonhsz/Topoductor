import { envMs } from '../http/env-duration'

// Hosts older than 1.4.3xx read pausedForMs up to 120 s (cloud-web-session-cloud-client.ts).
const MAX_PAUSE_MS = 120_000
// A host counts as online this long past the pause it was given, for the trip and a slow poll.
const ONLINE_MARGIN_MS = 30_000

export type WebSessionPollPacing = {
  holdMs: number
  /** While the host runs a session: a browser opening its link waits at most about this. */
  pauseMs: number
  /** With no session: a session started from the cloud page waits at most about this. */
  idlePauseMs: number
}

/** Answers at once by default: a held function is billed for every second it waits. */
export function webSessionPollPacing(env: NodeJS.ProcessEnv = process.env): WebSessionPollPacing {
  return {
    holdMs: envMs(env.TOPO_WEB_SESSIONS_POLL_HOLD_MS, 0, 25_000),
    pauseMs: envMs(env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS, 30_000, MAX_PAUSE_MS),
    idlePauseMs: envMs(env.TOPO_WEB_SESSIONS_POLL_IDLE_PAUSE_MS, 60_000, MAX_PAUSE_MS)
  }
}

/** How long after its last poll a host still counts as online: longer than any pause it is given. */
export function webSessionHostOnlineMs(env: NodeJS.ProcessEnv = process.env): number {
  const { holdMs, pauseMs, idlePauseMs } = webSessionPollPacing(env)
  return holdMs + Math.max(pauseMs, idlePauseMs) + ONLINE_MARGIN_MS
}
