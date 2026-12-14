import { randomUUID } from 'node:crypto'
import { COMPRESSED_FRAMES_CLIENT_CAPABILITY } from '../../../shared/remote-runtime/e2ee/paired-e2ee-compressed-frame'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import {
  openRemoteRuntimePassthroughSocket,
  type RemoteRuntimePassthroughSocket
} from '../../../shared/remote-runtime/remote-runtime-passthrough-socket'
import {
  pairedRuntimeConnectionToken,
  type PairedRuntimeConnection
} from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parseRemoteRuntimeRpcFrame } from '../../../shared/remote-runtime/requests/remote-runtime-request-frames'
import {
  LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY,
  LINKED_THREAD_RELAYED_READ_METHODS,
  LINKED_THREAD_RELAYED_STREAM_METHODS
} from '../../../shared/linked-threads/linked-thread-read-only-methods'
import { RELAYED_STREAM_CARRIERS } from '../mobile-desktop-relay/relayed-stream-carriers'

const LINKED_THREAD_CONNECT_TIMEOUT_MS = 15_000

/** The thread's host, as the relaying host reaches it through its own pairing. */
export type LinkedThreadOrigin = {
  environmentId: string
  name: string
  connection: PairedRuntimeConnection
}

export type LinkedThreadSocketOpener = typeof openRemoteRuntimePassthroughSocket

type LinkedThreadHop = {
  origin: LinkedThreadOrigin
  method: string
  params: unknown
  /** The viewer's own capabilities, so the origin shapes frames for the viewer, not the relay. */
  clientCapabilities: readonly string[]
  signal?: AbortSignal
  openSocket?: LinkedThreadSocketOpener
}

/** Keeps the origin's own error code across hops; generic runtime errors would lose why a read failed. */
export class LinkedThreadRelayError extends RemoteRuntimeClientError {}

function relayError(error: unknown): LinkedThreadRelayError {
  if (error instanceof LinkedThreadRelayError) {
    return error
  }
  return error instanceof RemoteRuntimeClientError
    ? new LinkedThreadRelayError(error.code, error.message, { data: error.data })
    : new LinkedThreadRelayError('remote_runtime_unavailable', String(error))
}

function refused(message: string): LinkedThreadRelayError {
  return new LinkedThreadRelayError('forbidden', message)
}

/** Streams whose frames carry no host-assigned id; terminal ids would need the phone relay's renumbering. */
export function isRelayableLinkedThreadStream(method: string): boolean {
  return (
    LINKED_THREAD_RELAYED_STREAM_METHODS.has(method) &&
    (RELAYED_STREAM_CARRIERS.get(method) ?? 'none') === 'none'
  )
}

/** Refuses before any hop is dialled, so a viewer cannot make this host reach out for a write. */
export function assertLinkedThreadRelayable(kind: 'stream' | 'read', method: string): void {
  const relayable =
    kind === 'stream'
      ? isRelayableLinkedThreadStream(method)
      : LINKED_THREAD_RELAYED_READ_METHODS.has(method)
  if (!relayable) {
    throw refused(`Method '${method}' is not available read-only; connect to interact.`)
  }
}

// Compressed frames would hide replies from this relay, which reads every frame it forwards.
function readOnlyCapabilities(capabilities: readonly string[]): string[] {
  return [
    ...capabilities.filter(
      (capability) =>
        capability !== COMPRESSED_FRAMES_CLIENT_CAPABILITY &&
        capability !== LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY
    ),
    LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY
  ]
}

/** One read-only socket per hop: the origin pins it read-only, and this relay forwards only reads. */
function openHop(
  hop: LinkedThreadHop,
  onResponse: (response: {
    ok: boolean
    result?: unknown
    error?: { code: string; message: string }
  }) => void,
  onClose: (error: RemoteRuntimeClientError) => void
): { requestId: string; opened: Promise<RemoteRuntimePassthroughSocket> } {
  const requestId = `linked-thread:${randomUUID()}`
  const open = hop.openSocket ?? openRemoteRuntimePassthroughSocket
  const opened = open(
    hop.origin.connection,
    readOnlyCapabilities(hop.clientCapabilities),
    {
      onText: (plaintext) => {
        const frame = parseRemoteRuntimeRpcFrame(plaintext)
        if (frame.type === 'error') {
          onClose(frame.error)
          return
        }
        if (frame.type === 'response' && frame.response.id === requestId) {
          onResponse(frame.response)
        }
      },
      onBinary: () => {},
      onClose
    },
    { timeoutMs: LINKED_THREAD_CONNECT_TIMEOUT_MS }
  ).then((socket) => {
    const sent = socket.send(
      JSON.stringify({
        id: requestId,
        deviceToken: pairedRuntimeConnectionToken(hop.origin.connection),
        method: hop.method,
        params: hop.params
      })
    )
    if (!sent) {
      socket.close()
      throw new RemoteRuntimeClientError(
        'remote_runtime_unavailable',
        `${hop.origin.name} could not take the request.`
      )
    }
    return socket
  })
  return { requestId, opened }
}

/** Forwards one read-only stream to the origin; settles when the viewer leaves or the origin ends it. */
export function relayLinkedThreadStream(
  hop: LinkedThreadHop & { emit: (result: unknown) => void }
): Promise<void> {
  return new Promise((resolve, reject) => {
    assertLinkedThreadRelayable('stream', hop.method)
    let settled = false
    let socket: RemoteRuntimePassthroughSocket | null = null
    const finish = (error: RemoteRuntimeClientError | null): void => {
      if (settled) {
        return
      }
      settled = true
      hop.signal?.removeEventListener('abort', onAbort)
      socket?.close()
      if (error) {
        reject(relayError(error))
      } else {
        resolve()
      }
    }
    const onAbort = (): void => finish(null)
    hop.signal?.addEventListener('abort', onAbort, { once: true })
    if (hop.signal?.aborted) {
      finish(null)
      return
    }
    const { opened } = openHop(
      hop,
      (response) => {
        if (settled) {
          return
        }
        if (response.ok) {
          hop.emit(response.result)
          return
        }
        finish(
          new RemoteRuntimeClientError(
            response.error?.code ?? 'runtime_error',
            response.error?.message ?? `${hop.origin.name} ended the stream.`
          )
        )
      },
      (error) => finish(error)
    )
    opened.then(
      (open) => {
        if (settled) {
          open.close()
          return
        }
        socket = open
      },
      (error: unknown) => finish(relayError(error))
    )
  })
}

/** Forwards one read-only request to the origin and returns its result. */
export function relayLinkedThreadRead(
  hop: LinkedThreadHop & { timeoutMs?: number }
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    assertLinkedThreadRelayable('read', hop.method)
    let settled = false
    let socket: RemoteRuntimePassthroughSocket | null = null
    const timer = setTimeout(
      () =>
        finish(
          new RemoteRuntimeClientError(
            'runtime_timeout',
            `${hop.origin.name} did not answer in time.`
          )
        ),
      hop.timeoutMs ?? LINKED_THREAD_CONNECT_TIMEOUT_MS
    )
    const finish = (outcome: RemoteRuntimeClientError | { result: unknown }): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      hop.signal?.removeEventListener('abort', onAbort)
      socket?.close()
      if (outcome instanceof RemoteRuntimeClientError) {
        reject(relayError(outcome))
      } else {
        resolve(outcome.result)
      }
    }
    const onAbort = (): void =>
      finish(new RemoteRuntimeClientError('cancelled', 'The viewer left before the read finished.'))
    hop.signal?.addEventListener('abort', onAbort, { once: true })
    const { opened } = openHop(
      hop,
      (response) =>
        finish(
          response.ok
            ? { result: response.result }
            : new RemoteRuntimeClientError(
                response.error?.code ?? 'runtime_error',
                response.error?.message ?? `${hop.origin.name} refused the read.`
              )
        ),
      (error) => finish(error)
    )
    opened.then(
      (open) => {
        if (settled) {
          open.close()
          return
        }
        socket = open
      },
      (error: unknown) => finish(relayError(error))
    )
  })
}
