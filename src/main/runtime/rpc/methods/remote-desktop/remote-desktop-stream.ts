import { connect as connectTcp, type Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { REMOTE_DESKTOP_DEFAULT_VNC_PORT } from '../../../../../shared/remote-desktop/remote-desktop-contract'
import {
  RemoteDesktopCloseParams,
  RemoteDesktopStreamParams,
  RemoteDesktopViewParams,
  RemoteDesktopWriteParams,
  type RemoteDesktopStreamEvent
} from '../../../../../shared/rpc-contract/remote-desktop-params'
import { defineMethod, defineStreamingMethod } from '../../core'
import {
  findDesktopAgentBinary,
  openDesktopAgent,
  type DesktopAgentLease
} from '../../../../remote-desktop/desktop-agent/desktop-agent-process'

const CONNECT_TIMEOUT_MS = 10_000
const LOOPBACK = '127.0.0.1'

type StreamSession = {
  socket: Socket
  connectionId: string | undefined
  lease: DesktopAgentLease | null
}

export type RemoteDesktopStreamDependencies = {
  connect: (host: string, port: number) => Socket
  /** Topo's bundled VNC server; null when this build or platform has none. */
  openLocalAgent: (signal: AbortSignal | undefined) => Promise<DesktopAgentLease | null>
}

async function openBundledAgent(
  signal: AbortSignal | undefined
): Promise<DesktopAgentLease | null> {
  const binary = await findDesktopAgentBinary()
  return binary ? openDesktopAgent(binary, signal) : null
}

/** Streams this host's own VNC server to a paired client; bytes ride the client's encrypted RPC channel. */
export function createRemoteDesktopStreamMethods(
  dependencies: RemoteDesktopStreamDependencies = {
    connect: (host, port) => connectTcp({ host, port }),
    openLocalAgent: openBundledAgent
  }
) {
  const sessions = new Map<string, StreamSession>()

  return [
    defineStreamingMethod({
      name: 'remoteDesktop.stream',
      permission: 'desktop-control',
      share: 'not-shared',
      callers: { phone: 'execution-host', teammate: 'refused' },
      params: RemoteDesktopStreamParams,
      handler: async (params, { runtime, connectionId, signal }, emit) => {
        const send = (event: RemoteDesktopStreamEvent): void => emit(event)
        // The client registry retires a stream only on `end`.
        const end = (closed: RemoteDesktopStreamEvent & { type: 'closed' }): void => {
          send(closed)
          emit({ type: 'end' })
        }
        // An explicit port targets a system VNC server; otherwise Topo shares the screen itself.
        let lease: DesktopAgentLease | null = null
        let agentError: string | null = null
        if (params?.port === undefined) {
          try {
            lease = await dependencies.openLocalAgent(signal)
          } catch (error) {
            agentError = describe(error)
          }
        }
        const port = lease?.port ?? params?.port ?? REMOTE_DESKTOP_DEFAULT_VNC_PORT
        let socket: Socket
        try {
          socket = await connectSocket(dependencies.connect, LOOPBACK, port, signal)
        } catch (error) {
          lease?.close()
          if (!signal?.aborted) {
            end({
              type: 'closed',
              error: {
                code: 'vnc_unreachable',
                message: agentError
                  ? `Topo could not share this screen (${agentError}).`
                  : `Could not reach the screen sharing service on port ${port} (${describe(error)}). On a Mac, turn on Screen Sharing in System Settings > General > Sharing.`
              }
            })
          }
          return
        }
        const subscriptionId = `remote-desktop-${randomUUID()}`
        await new Promise<void>((resolve) => {
          let finished = false
          const finish = (error?: RemoteDesktopStreamEvent & { type: 'closed' }): void => {
            if (finished) {
              return
            }
            finished = true
            sessions.delete(subscriptionId)
            signal?.removeEventListener('abort', onAbort)
            socket.destroy()
            lease?.close()
            end(error ?? { type: 'closed' })
            resolve()
          }
          const onAbort = (): void => runtime.parts.events.subscriptions.cleanup(subscriptionId)
          sessions.set(subscriptionId, { socket, connectionId, lease })
          runtime.parts.events.subscriptions.register(subscriptionId, () => finish(), connectionId)
          signal?.addEventListener('abort', onAbort, { once: true })
          socket.setNoDelay(true)
          if (lease?.auth.kind === 'token') {
            // Proves to the agent this socket is Topo's; the paired viewer then needs no VNC password.
            socket.write(lease.auth.token)
          }
          socket.on('data', (bytes: Buffer) => {
            if (!finished) {
              send({ type: 'data', data: bytes.toString('base64') })
            }
          })
          socket.on('error', () => undefined)
          socket.on('close', () => {
            finish({
              type: 'closed',
              error: { code: 'session_lost', message: 'The remote desktop connection closed.' }
            })
            runtime.parts.events.subscriptions.cleanup(subscriptionId)
          })
          send({
            type: 'ready',
            subscriptionId,
            ...(lease ? { agentMode: lease.mode, monitors: lease.monitors } : {}),
            // An older installed service still uses a one-time password; it rides the encrypted channel.
            ...(lease?.auth.kind === 'password'
              ? { credential: { password: lease.auth.password } }
              : {})
          })
          if (signal?.aborted) {
            onAbort()
          }
        })
      }
    }),
    defineMethod({
      name: 'remoteDesktop.write',
      permission: 'desktop-control',
      share: 'not-shared',
      callers: { phone: 'execution-host', teammate: 'refused' },
      params: RemoteDesktopWriteParams,
      handler: async (params, { connectionId }) => {
        const session = sessions.get(params.subscriptionId)
        // Only the socket that opened a session may type into it.
        if (!session || session.connectionId !== connectionId || session.socket.destroyed) {
          return { written: false }
        }
        session.socket.write(Buffer.from(params.data, 'base64'))
        return { written: true }
      }
    }),
    defineMethod({
      name: 'remoteDesktop.view',
      permission: 'desktop-control',
      share: 'not-shared',
      callers: { phone: 'execution-host', teammate: 'refused' },
      params: RemoteDesktopViewParams,
      handler: async (params, { connectionId }) => {
        const session = sessions.get(params.subscriptionId)
        const monitors = session?.lease?.monitors ?? []
        const { monitor, fit } = params
        if (
          !session?.lease ||
          session.connectionId !== connectionId ||
          (monitor === undefined && fit === undefined) ||
          (typeof monitor === 'number' && monitor >= monitors.length)
        ) {
          return { changed: false }
        }
        if (monitor !== undefined) {
          session.lease.setView(monitor)
        }
        if (fit !== undefined) {
          session.lease.setFit(fit)
        }
        return { changed: true }
      }
    }),
    defineMethod({
      name: 'remoteDesktop.close',
      permission: 'desktop-control',
      share: 'not-shared',
      callers: { phone: 'execution-host', teammate: 'refused' },
      params: RemoteDesktopCloseParams,
      handler: async (params, { runtime, connectionId }) => ({
        closed: runtime.parts.events.subscriptions.cleanupIfOwnedByConnection(
          params.subscriptionId,
          connectionId
        )
      })
    })
  ] as const
}

function connectSocket(
  connect: RemoteDesktopStreamDependencies['connect'],
  host: string,
  port: number,
  signal: AbortSignal | undefined
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const socket = connect(host, port)
    const fail = (error: Error): void => {
      cleanup()
      socket.destroy()
      reject(error)
    }
    const timer = setTimeout(() => fail(new Error('timed out')), CONNECT_TIMEOUT_MS)
    const onAbort = (): void => fail(new Error('aborted'))
    const onConnect = (): void => {
      cleanup()
      resolve(socket)
    }
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      socket.off('connect', onConnect)
      socket.off('error', fail)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    socket.once('connect', onConnect)
    socket.once('error', fail)
  })
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const REMOTE_DESKTOP_STREAM_METHODS = createRemoteDesktopStreamMethods()
