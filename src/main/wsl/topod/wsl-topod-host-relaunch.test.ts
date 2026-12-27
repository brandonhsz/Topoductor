import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopodTerminalCensus } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type { TopodSlotOptions } from '../../managed-server/activation/topod-recovery-slot'
import type { TopodRemoteContext } from '../../managed-server/install/topod-remote-context'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WslTopodLaunchFacts } from './wsl-topod-active-probe'
import type { WslTopodHostTarget } from './wsl-topod-host-target'
import type { WslTopodIncumbent } from './wsl-topod-incumbent'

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

const { relaunchUnlessMoveReady } = await import('./wsl-topod-host-relaunch')

const IDLE: TopodTerminalCensus = {
  liveSessions: 0,
  startedSinceActivation: 0,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
}

let environment = 0

const DISTRO_ID = '11111111-2222-3333-4444-555555555555'

type RelaunchReads = {
  connectDistroId?: string | null
  restartedDistroId?: string | null
  moveRunning?: boolean
  environmentId?: string
}

function relaunch(
  census: TopodTerminalCensus,
  recounted: TopodTerminalCensus = census,
  launch: WslTopodLaunchFacts = { mode: 'other', distroGuid: null },
  distroId: string | null = DISTRO_ID,
  {
    connectDistroId = null,
    restartedDistroId = DISTRO_ID,
    moveRunning = false,
    // Restarts are remembered per environment for the session; keep cases independent.
    environmentId = `wsl-${(environment += 1)}`
  }: RelaunchReads = {}
) {
  const incumbent: WslTopodIncumbent = {
    census,
    readiness: null,
    recount: async () => ({ ...recounted, admissionClosedUntil: 60_000 }),
    releaseAdmission: async () => {}
  }
  return relaunchUnlessMoveReady({
    environmentId,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed incumbent read and stop never touch the context.
    context: {} as TopodRemoteContext<WslTopodHostTarget>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked lock, record, stop and wake never read the slot.
    slot: {} as TopodSlotOptions,
    fullVersion: '1.4.269',
    paired: null,
    moveRunning: () => moveRunning,
    readIncumbent: async () => incumbent,
    launch,
    connectDistroId,
    rereadDistroId: async () => distroId,
    reprobe: async () => ({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the relaunch only passes readiness through.
      readiness: {} as ServeReadiness,
      launch: { mode: 'wsl-host' as const, distroGuid: restartedDistroId }
    })
  })
}

describe('relaunchUnlessMoveReady', () => {
  beforeEach(() => {
    stopIncumbent.mockReset()
    wakeStoppedManagedTopod.mockReset()
    stopIncumbent.mockResolvedValue({ state: 'retired' })
    wakeStoppedManagedTopod.mockResolvedValue({ outcome: 'started' })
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

  describe('when a WSL host started the server without the distro’s id', () => {
    const noId: WslTopodLaunchFacts = { mode: 'wsl-host', distroGuid: null }

    it('restarts it when nothing runs on it', async () => {
      expect(await relaunch(IDLE, IDLE, noId)).toMatchObject({ ready: true, deferredUpdate: null })
      expect(stopIncumbent).toHaveBeenCalledTimes(1)
    })

    it('keeps it serving, with the restart offered, while a terminal runs', async () => {
      const busy = { ...IDLE, liveSessions: 1 }
      expect(await relaunch(busy, busy, noId)).toMatchObject({
        ready: true,
        deferredUpdate: { code: 'topod_distro_id_unproven', forceable: false }
      })
      expect(stopIncumbent).not.toHaveBeenCalled()
    })

    it('restarts one that has the id of an earlier registration', async () => {
      const oldId = { ...noId, distroGuid: '99999999-2222-3333-4444-555555555555' }
      const result = await relaunch(IDLE, IDLE, oldId, DISTRO_ID, { connectDistroId: DISTRO_ID })
      expect(result).toMatchObject({ ready: true, deferredUpdate: null })
      expect(stopIncumbent).toHaveBeenCalledTimes(1)
    })

    it('leaves one with the current id alone when only this connect read an old one', async () => {
      const current = { ...noId, distroGuid: DISTRO_ID }
      const stale = { connectDistroId: '99999999-2222-3333-4444-555555555555' }
      expect(await relaunch(IDLE, IDLE, current, DISTRO_ID, stale)).toBeNull()
      expect(stopIncumbent).not.toHaveBeenCalled()
    })

    it('offers the restart again when the restarted server still has no id', async () => {
      const result = await relaunch(IDLE, IDLE, noId, DISTRO_ID, { restartedDistroId: null })
      expect(result).toMatchObject({
        ready: true,
        deferredUpdate: { code: 'topod_distro_id_unproven' }
      })
    })

    it('restarts it once per session, then only offers the restart', async () => {
      const sameHost = { environmentId: 'wsl-restarted-once' }
      await relaunch(IDLE, IDLE, noId, DISTRO_ID, sameHost)
      expect(await relaunch(IDLE, IDLE, noId, DISTRO_ID, sameHost)).toMatchObject({
        ready: true,
        deferredUpdate: { code: 'topod_distro_id_unproven' }
      })
      expect(stopIncumbent).toHaveBeenCalledTimes(1)
    })

    it('keeps it running while a project moves to it', async () => {
      const result = await relaunch(IDLE, IDLE, noId, DISTRO_ID, { moveRunning: true })
      expect(result).toMatchObject({
        ready: true,
        deferredUpdate: { code: 'topod_distro_id_unproven' }
      })
      expect(stopIncumbent).not.toHaveBeenCalled()
    })

    it('leaves it alone while Windows does not say the id', async () => {
      expect(await relaunch(IDLE, IDLE, noId, null)).toBeNull()
      expect(stopIncumbent).not.toHaveBeenCalled()
    })
  })
})
