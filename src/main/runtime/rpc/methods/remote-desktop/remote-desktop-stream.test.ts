import { EventEmitter } from 'node:events'
import type { Socket } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../../core'
import { createRemoteDesktopStreamMethods } from './remote-desktop-stream'
import type { DesktopAgentLease } from '../../../../remote-desktop/desktop-agent/desktop-agent-process'

class FakeSocket extends EventEmitter {
  destroyed = false
  written: Buffer[] = []
  setNoDelay = vi.fn()
  write(bytes: Buffer): boolean {
    this.written.push(bytes)
    return true
  }
  destroy(): void {
    if (!this.destroyed) {
      this.destroyed = true
      this.emit('close')
    }
  }
}

function fakeRuntime() {
  const cleanups = new Map<string, { run: () => void; connectionId?: string }>()
  return {
    parts: {
      events: {
        subscriptions: {
          register: (id: string, run: () => void, connectionId?: string) => {
            cleanups.set(id, { run, connectionId })
          },
          cleanup: (id: string) => {
            const entry = cleanups.get(id)
            cleanups.delete(id)
            entry?.run()
          },
          cleanupIfOwnedByConnection: (id: string, connectionId?: string) => {
            const entry = cleanups.get(id)
            if (!entry || entry.connectionId !== connectionId) {
              return false
            }
            cleanups.delete(id)
            entry.run()
            return true
          }
        }
      }
    }
  }
}

type AgentOutcome = { lease: DesktopAgentLease } | { error: string } | null

function setup(connectOutcome: 'connect' | 'refuse' = 'connect', agent: AgentOutcome = null) {
  const socket = new FakeSocket()
  const connect = vi.fn(() => {
    queueMicrotask(() =>
      connectOutcome === 'connect'
        ? socket.emit('connect')
        : socket.emit('error', new Error('ECONNREFUSED'))
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service touches only the Socket members FakeSocket implements.
    return socket as unknown as Socket
  })
  const openLocalAgent = vi.fn(async () => {
    if (agent && 'error' in agent) {
      throw new Error(agent.error)
    }
    return agent?.lease ?? null
  })
  const [stream, write, view, close] = createRemoteDesktopStreamMethods({ connect, openLocalAgent })
  const runtime = fakeRuntime()
  const events: unknown[] = []
  const ctx = (connectionId: string): RpcContext =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only the subscription members fakeRuntime provides.
    ({ runtime, connectionId }) as unknown as RpcContext
  const done = stream.handler({}, ctx('conn-a'), (event) => {
    events.push(event)
  })
  return { socket, connect, openLocalAgent, write, view, close, runtime, events, ctx, done }
}

async function readySubscription(events: unknown[]): Promise<string> {
  await vi.waitFor(() => expect(events[0]).toMatchObject({ type: 'ready' }))
  const ready = events[0]
  const subscriptionId =
    typeof ready === 'object' && ready !== null && 'subscriptionId' in ready
      ? ready.subscriptionId
      : null
  if (typeof subscriptionId !== 'string') {
    throw new Error('ready frame carried no subscription id')
  }
  return subscriptionId
}

const MONITORS = [
  { x: 0, y: 0, width: 1920, height: 1080, primary: true },
  { x: 1920, y: 0, width: 1920, height: 1080, primary: false }
]

function agentLease(auth: DesktopAgentLease['auth'], mode: DesktopAgentLease['mode']) {
  return {
    port: 61234,
    auth,
    mode,
    monitors: MONITORS,
    setView: vi.fn(),
    setFit: vi.fn(),
    close: vi.fn()
  }
}

describe('remoteDesktop.stream', () => {
  it('connects to the host’s own VNC port and relays bytes both ways', async () => {
    const { socket, connect, write, events, ctx } = setup()
    const subscriptionId = await readySubscription(events)
    expect(connect).toHaveBeenCalledWith('127.0.0.1', 5900)

    socket.emit('data', Buffer.from('RFB 003.008\n'))
    expect(events[1]).toEqual({
      type: 'data',
      data: Buffer.from('RFB 003.008\n').toString('base64')
    })

    await write.handler(
      { subscriptionId, data: Buffer.from('hi').toString('base64') },
      ctx('conn-a')
    )
    expect(socket.written.map(String)).toEqual(['hi'])
  })

  it('ignores writes and closes from another connection', async () => {
    const { socket, write, close, events, ctx } = setup()
    const subscriptionId = await readySubscription(events)

    expect(await write.handler({ subscriptionId, data: 'aGk=' }, ctx('conn-b'))).toEqual({
      written: false
    })
    expect(await close.handler({ subscriptionId }, ctx('conn-b'))).toEqual({ closed: false })
    expect(socket.written).toHaveLength(0)
    expect(socket.destroyed).toBe(false)
  })

  it('ends the stream when its owner closes it', async () => {
    const { socket, close, events, ctx, done } = setup()
    const subscriptionId = await readySubscription(events)

    expect(await close.handler({ subscriptionId }, ctx('conn-a'))).toEqual({ closed: true })
    await done
    expect(socket.destroyed).toBe(true)
    expect(events.slice(-2)).toEqual([{ type: 'closed' }, { type: 'end' }])
  })

  it('reports a lost session when the VNC server hangs up', async () => {
    const { socket, events, done } = setup()
    await readySubscription(events)

    socket.destroy()
    await done
    expect(events.slice(-2)).toEqual([
      {
        type: 'closed',
        error: { code: 'session_lost', message: 'The remote desktop connection closed.' }
      },
      { type: 'end' }
    ])
  })

  it('reports an unreachable VNC server without opening a session', async () => {
    const { events, done } = setup('refuse')
    await done
    expect(events[0]).toMatchObject({ type: 'closed', error: { code: 'vnc_unreachable' } })
    expect(events[1]).toEqual({ type: 'end' })
  })

  it('serves the screen through Topo’s agent, proving the socket with its token first', async () => {
    const auth = { kind: 'token' as const, token: 'a'.repeat(32) }
    const lease = agentLease(auth, 'system')
    const { socket, connect, events } = setup('connect', { lease })
    await readySubscription(events)
    expect(connect).toHaveBeenCalledWith('127.0.0.1', 61234)
    expect(socket.written[0]?.toString()).toBe(auth.token)
    expect(events[0]).toMatchObject({ agentMode: 'system' })
    expect(events[0]).not.toHaveProperty('credential')

    socket.destroy()
    expect(lease.close).toHaveBeenCalled()
  })

  it('lists the host’s monitors and lets only the session’s owner switch between them', async () => {
    const lease = agentLease({ kind: 'token', token: 'a'.repeat(32) }, 'user')
    const { view, events, ctx } = setup('connect', { lease })
    const subscriptionId = await readySubscription(events)
    expect(events[0]).toMatchObject({ monitors: MONITORS })

    expect(await view.handler({ subscriptionId, monitor: 1 }, ctx('conn-a'))).toEqual({
      changed: true
    })
    expect(await view.handler({ subscriptionId, monitor: null }, ctx('conn-a'))).toEqual({
      changed: true
    })
    expect(lease.setView.mock.calls).toEqual([[1], [null]])

    expect(await view.handler({ subscriptionId, monitor: 2 }, ctx('conn-a'))).toEqual({
      changed: false
    })
    expect(await view.handler({ subscriptionId, monitor: 0 }, ctx('conn-b'))).toEqual({
      changed: false
    })
    expect(lease.setView).toHaveBeenCalledTimes(2)
  })

  it('shrinks the stream to the viewer’s screen without touching the monitor', async () => {
    const lease = agentLease({ kind: 'token', token: 'a'.repeat(32) }, 'user')
    const { view, events, ctx } = setup('connect', { lease })
    const subscriptionId = await readySubscription(events)

    const fit = { width: 1170, height: 2532 }
    expect(await view.handler({ subscriptionId, fit }, ctx('conn-a'))).toEqual({ changed: true })
    expect(await view.handler({ subscriptionId, fit: null }, ctx('conn-a'))).toEqual({
      changed: true
    })
    expect(lease.setFit.mock.calls).toEqual([[fit], [null]])
    expect(lease.setView).not.toHaveBeenCalled()

    expect(await view.handler({ subscriptionId }, ctx('conn-a'))).toEqual({ changed: false })
    expect(await view.handler({ subscriptionId, fit }, ctx('conn-b'))).toEqual({ changed: false })
    expect(lease.setFit).toHaveBeenCalledTimes(2)
  })

  it('hands the client the one-time password of an agent from an older installed service', async () => {
    const auth = { kind: 'password' as const, password: 'Pw8chars' }
    const lease = agentLease(auth, 'system')
    const { socket, events } = setup('connect', { lease })
    await readySubscription(events)
    expect(socket.written).toEqual([])
    expect(events[0]).toMatchObject({ credential: { password: 'Pw8chars' }, agentMode: 'system' })
    socket.destroy()
  })

  it('uses an explicit port without starting the agent', async () => {
    const auth = { kind: 'token' as const, token: 'a'.repeat(32) }
    const lease = agentLease(auth, 'user')
    const socket = new FakeSocket()
    const connect = vi.fn(() => {
      queueMicrotask(() => socket.emit('connect'))
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the service touches only the Socket members FakeSocket implements.
      return socket as unknown as Socket
    })
    const openLocalAgent = vi.fn(async () => lease)
    const [stream] = createRemoteDesktopStreamMethods({ connect, openLocalAgent })
    const events: unknown[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only the subscription members fakeRuntime provides.
    const ctx = { runtime: fakeRuntime(), connectionId: 'conn-a' } as unknown as RpcContext
    void stream.handler({ port: 5901 }, ctx, (event) => {
      events.push(event)
    })
    await readySubscription(events)
    expect(openLocalAgent).not.toHaveBeenCalled()
    expect(connect).toHaveBeenCalledWith('127.0.0.1', 5901)
  })

  it('falls back to a system VNC server, then reports the agent failure if none answers', async () => {
    const { connect, events, done } = setup('refuse', {
      error: 'Wayland sessions are not supported yet'
    })
    await done
    expect(connect).toHaveBeenCalledWith('127.0.0.1', 5900)
    expect(events[0]).toMatchObject({
      type: 'closed',
      error: {
        code: 'vnc_unreachable',
        message: 'Topo could not share this screen (Wayland sessions are not supported yet).'
      }
    })
  })
})
