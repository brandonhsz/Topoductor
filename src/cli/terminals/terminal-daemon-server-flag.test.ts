import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime/client'
import { TERMINAL_DAEMON_HANDLERS } from './terminal-daemon'

afterEach(() => {
  vi.restoreAllMocks()
})

const severedStatus = {
  severed: { pid: 42, linuxStartTicks: '1', bootId: 'boot', liveSessionCount: 2 },
  daemon: { verdict: 'live', pid: 42, detail: 'running', processCeiling: null }
}

describe('terminal-daemon status restart hint', () => {
  it.each([
    [
      new Map([['environment', 'build-box']]),
      '`topo terminal-daemon restart --yes --environment build-box`'
    ],
    [
      new Map([['environment', 'Local']]),
      '`topo terminal-daemon restart --yes --environment local`'
    ],
    [
      new Map([['pairing-code', 'secret']]),
      '`topo terminal-daemon restart --yes --pairing-code <same code>`'
    ],
    [new Map<string, string>(), '`topo terminal-daemon restart --yes`']
  ])('keeps the selected server on the restart follow-up command', async (flags, expected) => {
    const client = new RuntimeClient('/unused', undefined, null, null, 'topo')
    vi.spyOn(client, 'call').mockResolvedValue({
      id: 'request',
      ok: true,
      result: severedStatus,
      _meta: { runtimeId: 'host' }
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    await TERMINAL_DAEMON_HANDLERS['terminal-daemon status']({
      flags,
      client,
      cwd: '/unused',
      json: false
    })

    expect(log).toHaveBeenCalledWith(expect.stringContaining(expected))
  })
})
