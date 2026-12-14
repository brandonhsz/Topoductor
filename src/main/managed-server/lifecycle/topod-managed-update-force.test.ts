import { describe, expect, it } from 'vitest'
import type { TopodTerminalCensus } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { emptyTopodActivationRecord } from '../activation/topod-activation-record'
import { CURRENT_TOPOD_DAEMON_PROTOCOL } from '../activation/topod-daemon-protocol-crossing'
import { planTopodUpdate } from '../activation/topod-update-plan'
import { managedTopodUpdateForce } from './topod-managed-update-decision'

// What a released topod answers when its daemon never started: no session or in-process count.
const OLDER_SERVER_UNCOUNTED: TopodTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  answered: true
}

function planWith(force: ReturnType<typeof managedTopodUpdateForce>) {
  return planTopodUpdate({
    record: { ...emptyTopodActivationRecord(), active: 'v1' },
    candidateVersion: 'v2',
    census: OLDER_SERVER_UNCOUNTED,
    candidateDaemonProtocol: CURRENT_TOPOD_DAEMON_PROTOCOL,
    // The candidate proved no daemon alive: the only terminals left run inside topod.
    hostDaemonProtocols: [],
    force
  })
}

describe('managedTopodUpdateForce', () => {
  it('keeps a bare force (CLI --force) deferring over an uncounted census', () => {
    const force = managedTopodUpdateForce({ force: true })
    expect(force).toBe('live-terminals')
    expect(planWith(force)).toMatchObject({ action: 'defer', forceable: true })
  })

  it('lets a confirmed force (CLI --force --yes) pass once no daemon is alive', () => {
    const force = managedTopodUpdateForce({ force: true, endInProcessTerminals: true })
    expect(force).toBe(true)
    expect(planWith(force)).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
  })

  it('ignores the confirmation without force', () => {
    expect(managedTopodUpdateForce({ force: false, endInProcessTerminals: true })).toBe(false)
    expect(managedTopodUpdateForce({ endInProcessTerminals: true })).toBeUndefined()
  })

  it('keeps the desktop Update anyway levels', () => {
    expect(
      managedTopodUpdateForce({
        force: true,
        pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
      })
    ).toBe(true)
    expect(managedTopodUpdateForce({ pastLiveTerminals: { incumbentVersion: 'v1' } })).toBe(
      'live-terminals'
    )
  })
})
