// A reconnect whose relaunch the slot guard refuses for good shows why at once; one that can clear
// keeps backing off.
import { describe, expect, it } from 'vitest'
import { TopodLaunchBlockedError } from '../../managed-server/activation/topod-launch-blocked'
import { UNVERIFIABLE_TOPOD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { retryableConnectFailure } from '../host-lifecycle/wsl-host-connect-failure'
import type { WslTopodConnectionStatus } from './wsl-topod-connection-status'
import { recoverWslTopod } from './wsl-topod-liveness-recovery'
import { WslTopodReconnectBackoff } from './wsl-topod-reconnect-backoff'

async function reconnect(error: Error) {
  const published: WslTopodConnectionStatus[] = []
  let attempts = 0
  await recoverWslTopod(
    {
      distro: 'Ubuntu',
      backoff: new WslTopodReconnectBackoff(() => 0),
      now: () => 0,
      current: () => true,
      wait: async () => {},
      publish: (status) => published.push(status),
      ensure: async () => {
        attempts += 1
        throw error
      },
      collectCensus: async () => UNVERIFIABLE_TOPOD_TERMINAL_CENSUS,
      arm: async () => {},
      readRunning: async () => ({ status: 'confirmed', distros: ['Ubuntu'] })
    },
    'topod-exited'
  )
  return { attempts, last: published.at(-1) }
}

describe('liveness reconnect whose relaunch the slot guard refuses', () => {
  it('stops at once on a lasting check and shows its text', async () => {
    const lasting = new TopodLaunchBlockedError('S2', false)
    const { attempts, last } = await reconnect(lasting)
    expect(attempts).toBe(1)
    expect(last).toMatchObject({ state: 'failed', reason: lasting.message })
    expect(lasting.message).toContain('(launch check S2)')
  })

  it('keeps backing off on a check that can clear by itself', async () => {
    const { attempts, last } = await reconnect(new TopodLaunchBlockedError('M2', true))
    expect(attempts).toBeGreaterThan(1)
    expect(last).toMatchObject({ state: 'failed' })
  })

  it('makes runtime calls retry only a check that can clear by itself', () => {
    const lasting = new TopodLaunchBlockedError('S2', false)
    expect(retryableConnectFailure('Ubuntu', lasting)).toBe(lasting)
    const clearing = new TopodLaunchBlockedError('M2', true)
    expect(retryableConnectFailure('Ubuntu', clearing)).not.toBe(clearing)
  })
})
