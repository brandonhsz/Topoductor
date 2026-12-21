import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopodTerminalCensus } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type { TopodSlotOptions } from '../../managed-server/activation/topod-recovery-slot'
import type { TopodRemoteContext } from '../../managed-server/install/topod-remote-context'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WslTopodHostTarget } from './wsl-topod-host-target'
import type { WslTopodIncumbent } from './wsl-topod-incumbent'
import { TopodLaunchBlockedError } from '../../managed-server/activation/topod-launch-blocked'
import { retryableConnectFailure } from '../host-lifecycle/wsl-host-connect-failure'

const { stopIncumbent, wakeStoppedManagedTopod } = vi.hoisted(() => ({
  stopIncumbent: vi.fn(),
  wakeStoppedManagedTopod: vi.fn()
}))
// The real fenced stop runs; only the lock, record and remote stop are faked.
vi.mock('../../managed-server/activation/topod-activation-lock', () => ({
  withTopodActivationLock: async (_slot: unknown, run: (lock: unknown) => unknown) =>
    await run({ retain: () => {} })
}))
vi.mock('../../managed-server/activation/topod-activation-record-store', () => ({
  readTopodActivationRecord: async () => ({ active: '1.4.269' })
}))
vi.mock(import('../../managed-server/lifecycle/topod-managed-remote-stop'), async (original) => ({
  ...(await original()),
  readRemoteTopodManagedStopTarget: async () => ({
    state: 'ready',
    fencedManagedStop: true,
    context: {
      version: '1.4.269',
      runtimeId: 'test-runtime',
      instance: {
        pid: 1,
        startedAtMs: 2000,
        nonce: 'test-start',
        lockPath: '/home/qa/.topo/topod.lock'
      }
    }
  })
}))
vi.mock('../../managed-server/lifecycle/topod-rollback-terminal-barrier', () => ({
  stopIncumbentBehindTerminalBarrier: stopIncumbent
}))
vi.mock('../../managed-server/lifecycle/topod-managed-wake', () => ({ wakeStoppedManagedTopod }))

const { relaunchAsWslHost } = await import('./wsl-topod-host-relaunch')

const IDLE: TopodTerminalCensus = {
  liveSessions: 0,
  startedSinceActivation: 0,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
}

let environment = 0

function relaunch(census: TopodTerminalCensus, recounted: TopodTerminalCensus = census) {
  const incumbent: WslTopodIncumbent = {
    census,
    readiness: null,
    recount: async () => ({ ...recounted, admissionClosedUntil: 60_000 }),
    releaseAdmission: async () => {}
  }
  // Restarts are remembered per environment for the session; keep cases independent.
  environment += 1
  return relaunchAsWslHost({
    environmentId: `wsl-${environment}`,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed incumbent read and stop never touch the context.
    context: {} as TopodRemoteContext<WslTopodHostTarget>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked lock, record, stop and wake never read the slot.
    slot: {} as TopodSlotOptions,
    fullVersion: '1.4.269',
    paired: null,
    moveRunning: false,
    readIncumbent: async () => incumbent,
    reprobe: async () => ({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the relaunch only passes readiness through.
      readiness: {} as ServeReadiness,
      launch: 'wsl-host' as const
    })
  })
}

describe('relaunchAsWslHost', () => {
  beforeEach(() => {
    stopIncumbent.mockReset()
    wakeStoppedManagedTopod.mockReset()
    stopIncumbent.mockResolvedValue({ state: 'retired' })
    wakeStoppedManagedTopod.mockResolvedValue({ outcome: 'started' })
  })

  it('restarts a server with no terminals and no chats', async () => {
    const result = await relaunch(IDLE)
    expect(result).toMatchObject({ ready: true, deferredUpdate: null })
    expect(stopIncumbent).toHaveBeenCalledTimes(1)
    expect(wakeStoppedManagedTopod).toHaveBeenCalledTimes(1)
  })

  it('keeps a server running a native chat with no terminals', async () => {
    const result = await relaunch({ ...IDLE, chatSessions: 1 })
    expect(result).toMatchObject({
      ready: true,
      deferredUpdate: { reason: expect.stringContaining('1 chat runs on it') }
    })
    expect(stopIncumbent).not.toHaveBeenCalled()
  })

  it('treats a server that cannot report its chats as running one', async () => {
    const { chatSessions: _, ...older } = IDLE
    for (const census of [older, { ...IDLE, chatSessions: null }]) {
      const result = await relaunch(census)
      expect(result).toMatchObject({
        ready: true,
        deferredUpdate: { reason: expect.stringContaining('could not tell whether a chat runs') }
      })
    }
    expect(stopIncumbent).not.toHaveBeenCalled()
  })

  it('keeps the server when a chat starts before the fenced recount', async () => {
    const result = await relaunch(IDLE, { ...IDLE, chatSessions: 2 })
    expect(result).toMatchObject({
      ready: true,
      deferredUpdate: { reason: expect.stringContaining('2 chats run on it') }
    })
    expect(stopIncumbent).not.toHaveBeenCalled()
    expect(wakeStoppedManagedTopod).not.toHaveBeenCalled()
  })

  // The restart's wake met an interrupted activation whose relaunch the slot guard refused for
  // good: the typed refusal reaches the reconnect ladder, which stops on it.
  it('rethrows a lasting slot-guard refusal from the restart typed', async () => {
    const lasting = new TopodLaunchBlockedError('S2', false, { context: 'recovery' })
    wakeStoppedManagedTopod.mockResolvedValue({
      outcome: 'recovery-refused',
      reason: lasting.message,
      launchBlocked: lasting
    })
    const error = await relaunch(IDLE).catch((caught: unknown) => caught)
    expect(error).toBe(lasting)
    expect(retryableConnectFailure('Ubuntu', error)).toBe(lasting)
  })
})
