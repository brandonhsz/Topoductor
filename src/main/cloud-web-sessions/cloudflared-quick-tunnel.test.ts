import { describe, expect, it } from 'vitest'
import {
  QUICK_TUNNEL_RATE_LIMITED,
  startQuickTunnelWithRetry,
  type QuickTunnel,
  type QuickTunnelOptions
} from './cloudflared-quick-tunnel'

const OPTIONS: QuickTunnelOptions = {
  binary: 'cloudflared',
  origin: 'http://127.0.0.1:1',
  workFolder: '/tmp/unused',
  probePath: '/'
}
const TUNNEL: QuickTunnel = {
  publicUrl: 'https://a.trycloudflare.com',
  exited: new Promise(() => {}),
  stop: async () => {}
}

function failing(errors: string[]) {
  let calls = 0
  const start = async () => {
    const error = errors[calls]
    calls += 1
    if (error) {
      throw new Error(error)
    }
    return TUNNEL
  }
  return { start, calls: () => calls }
}

describe('startQuickTunnelWithRetry', () => {
  it('waits out the rate limit and tries again', async () => {
    const script = failing([QUICK_TUNNEL_RATE_LIMITED, QUICK_TUNNEL_RATE_LIMITED])
    await expect(startQuickTunnelWithRetry(OPTIONS, [0, 0], script.start)).resolves.toBe(TUNNEL)
    expect(script.calls()).toBe(3)
  })

  it('gives up after its waits and never retries other failures', async () => {
    const limited = failing([QUICK_TUNNEL_RATE_LIMITED, QUICK_TUNNEL_RATE_LIMITED])
    await expect(startQuickTunnelWithRetry(OPTIONS, [0], limited.start)).rejects.toThrow(
      QUICK_TUNNEL_RATE_LIMITED
    )
    expect(limited.calls()).toBe(2)
    const exited = failing(['tunnel_exited'])
    await expect(startQuickTunnelWithRetry(OPTIONS, [0, 0], exited.start)).rejects.toThrow(
      'tunnel_exited'
    )
    expect(exited.calls()).toBe(1)
  })
})
