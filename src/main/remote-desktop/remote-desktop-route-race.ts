import type {
  RemoteDesktopError,
  RemoteDesktopOpenResult
} from '../../shared/remote-desktop/remote-desktop-contract'
import type { RemoteDesktopSessionSink } from './remote-desktop-session-service'

/** Long enough for a healthy Topo host to win, so its agent is preferred over a system VNC server. */
export const RUNTIME_HEAD_START_MS = 3_000

type OpenAttempt = (sink: RemoteDesktopSessionSink) => Promise<RemoteDesktopOpenResult>

/** Opens a paired host over Topo or straight to its VNC server, so an offline Topo never blocks the desktop. */
export async function raceRemoteDesktopRoutes(args: {
  openRuntime: OpenAttempt
  openDirect: OpenAttempt
  close: (sessionId: string) => Promise<void>
  sink: RemoteDesktopSessionSink
  headStartMs?: number
}): Promise<RemoteDesktopOpenResult> {
  const runtime = startAttempt(args.openRuntime, args.sink, args.close)
  let timer: NodeJS.Timeout | undefined
  const headStart = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), args.headStartMs ?? RUNTIME_HEAD_START_MS)
  })
  const early = await Promise.race([runtime.result, headStart])
  clearTimeout(timer)
  if (early?.ok) {
    return early
  }

  const direct = startAttempt(args.openDirect, args.sink, args.close)
  const winner = await Promise.race([
    whenOpened(runtime),
    whenOpened(direct),
    Promise.all([runtime.result, direct.result]).then(() => null)
  ])
  if (winner) {
    const loser = winner.attempt === runtime ? direct : runtime
    loser.discard()
    return winner.result
  }
  const [viaRuntime, viaDirect] = await Promise.all([runtime.result, direct.result])
  if (viaRuntime.ok) {
    return viaRuntime
  }
  return viaDirect.ok
    ? viaDirect
    : { ok: false, error: describeBothFailures(viaRuntime.error, viaDirect.error) }
}

type Attempt = { result: Promise<RemoteDesktopOpenResult>; discard: () => void }

function startAttempt(
  open: OpenAttempt,
  sink: RemoteDesktopSessionSink,
  close: (sessionId: string) => Promise<void>
): Attempt {
  let discarded = false
  const result = open({
    data: (bytes) => {
      if (!discarded) {
        sink.data(bytes)
      }
    },
    closed: (error) => {
      if (!discarded) {
        sink.closed(error)
      }
    }
  })
  return {
    result,
    discard: () => {
      discarded = true
      void result
        .then((late) => (late.ok ? close(late.sessionId) : undefined))
        .catch(() => undefined)
    }
  }
}

function whenOpened(
  attempt: Attempt
): Promise<{ attempt: Attempt; result: RemoteDesktopOpenResult }> {
  return new Promise((resolve, reject) => {
    attempt.result.then((result) => {
      if (result.ok) {
        resolve({ attempt, result })
      }
    }, reject)
  })
}

function describeBothFailures(
  runtime: RemoteDesktopError,
  direct: RemoteDesktopError
): RemoteDesktopError {
  // Without a direct route there was only one real attempt to report.
  if (direct.code !== 'vnc_unreachable') {
    return runtime
  }
  return {
    code: 'vnc_unreachable',
    message: `${direct.message} If you use Tailscale, check that it is connected on both computers. Topo's own connection also failed: ${runtime.message}`
  }
}
