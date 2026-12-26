import { describe, expect, it, vi } from 'vitest'
import type { RemoteDesktopOpenResult } from '../../shared/remote-desktop/remote-desktop-contract'
import { raceRemoteDesktopRoutes } from './remote-desktop-route-race'
import type { RemoteDesktopSessionSink } from './remote-desktop-session-service'

const opened = (sessionId: string): RemoteDesktopOpenResult => ({ ok: true, sessionId })
const runtimeDown: RemoteDesktopOpenResult = {
  ok: false,
  error: { code: 'session_lost', message: 'Topo is offline' }
}

function sink() {
  return { data: vi.fn(), closed: vi.fn() } satisfies RemoteDesktopSessionSink
}

describe('raceRemoteDesktopRoutes', () => {
  it('prefers Topo without touching the VNC port when it answers', async () => {
    const openDirect = vi.fn(async () => opened('direct'))
    const result = await raceRemoteDesktopRoutes({
      openRuntime: async () => opened('runtime'),
      openDirect,
      close: vi.fn(),
      sink: sink()
    })
    expect(result).toEqual(opened('runtime'))
    expect(openDirect).not.toHaveBeenCalled()
  })

  it('opens VNC directly while Topo hangs, and silences a late Topo session', async () => {
    const late = Promise.withResolvers<RemoteDesktopOpenResult>()
    const output = sink()
    let runtimeSink: RemoteDesktopSessionSink = output
    const close = vi.fn(async () => undefined)
    const result = await raceRemoteDesktopRoutes({
      openRuntime: (attemptSink) => {
        runtimeSink = attemptSink
        return late.promise
      },
      openDirect: async (attemptSink) => {
        attemptSink.data(new Uint8Array([1]))
        return opened('direct')
      },
      close,
      sink: output,
      headStartMs: 0
    })
    expect(result).toEqual(opened('direct'))

    late.resolve(opened('runtime'))
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith('runtime'))
    runtimeSink.data(new Uint8Array([2]))
    runtimeSink.closed()
    expect(output.data).toHaveBeenCalledTimes(1)
    expect(output.closed).not.toHaveBeenCalled()
  })

  it('still accepts a slow Topo when there is no VNC server', async () => {
    const late = Promise.withResolvers<RemoteDesktopOpenResult>()
    const result = raceRemoteDesktopRoutes({
      openRuntime: () => late.promise,
      openDirect: async () => {
        setImmediate(() => late.resolve(opened('runtime')))
        return { ok: false, error: { code: 'vnc_unreachable', message: 'refused' } }
      },
      close: vi.fn(),
      sink: sink(),
      headStartMs: 0
    })
    expect(await result).toEqual(opened('runtime'))
  })

  it('reports both failures when neither route answers', async () => {
    const result = await raceRemoteDesktopRoutes({
      openRuntime: async () => runtimeDown,
      openDirect: async () => ({
        ok: false,
        error: { code: 'vnc_unreachable', message: 'No VNC at 100.64.0.1:5900.' }
      }),
      close: vi.fn(),
      sink: sink()
    })
    const message = result.ok ? '' : result.error.message
    expect(message).toContain('100.64.0.1:5900')
    expect(message).toContain('Topo is offline')
  })
})
