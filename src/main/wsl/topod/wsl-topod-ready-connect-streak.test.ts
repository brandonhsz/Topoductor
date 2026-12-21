// @topo-isolated-worker -- vi.mock stands in for every deploy step before the ready answer.
// A WSL connect that ends ready launched nothing of its own (an admission served the running
// server), yet it proves the host serves: an earlier run of launch refusals there is over.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  endTopodLaunchBlockStreak,
  topodLaunchBlockStreakKey,
  retryTopodLaunchBlock,
  setTopodLaunchBlockClockForTests
} from '../../managed-server/activation/topod-launch-blocked'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { deployAndLaunchWslTopod } from './wsl-topod-deploy'

vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0', getPath: () => '/tmp/topo-user-data' })
}))
vi.mock('./wsl-topod-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: '0.1.0+aa01' }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: 'adopted', linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/lifecycle/topod-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedTopodSlot: () => ({})
}))
vi.mock('./wsl-topod-connect-state-snapshot', () => ({
  wslTopodConnectStateHints: () => ({ instanceLock: () => undefined })
}))
vi.mock('../../managed-server/activation/topod-activation-recovery', () => ({
  recoverInterruptedTopodActivation: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-topod-instance-adoption', () => ({
  adoptUnrecordedWslTopod: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-topod-install-refusal', () => ({ refuseUninstalled: async () => {} }))
vi.mock('../../topod/artifact-slots/topod-artifact-materializer', () => ({
  materializeTopodArtifact: async () => '/tmp/topod'
}))
vi.mock('../../managed-server/install/remote-versioned-install', async (original) => ({
  ...(await original<object>()),
  readLocalFullVersion: () => '0.1.0+aa01'
}))
vi.mock('../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves', () => ({
  isWslMoveUnderwayOnHost: () => false
}))
vi.mock('./wsl-topod-active-probe', async (original) => ({
  ...(await original<object>()),
  readWslTopodPid: async () => 42
}))
// The admission serves the running server through the deploy's own ready answer.
vi.mock('./wsl-topod-update-admission', async (original) => ({
  ...(await original<object>()),
  admitWslTopodLaunch: async (
    _admission: unknown,
    _name: string,
    readyLaunch: (serving: { fullVersion: string; readiness: object }) => Promise<object>
  ) => readyLaunch({ fullVersion: '0.1.0+aa01', readiness: {} })
}))

const transport = {
  getTarget: () => ({ kind: 'wsl', id: 'wsl:Ubuntu', distro: 'Ubuntu', label: 'Ubuntu' })
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps only name the target.
const conn = transport as unknown as TopodHostTransport
const key = topodLaunchBlockStreakKey(conn, '/home/u/.topo-remote/.topod-activation-transaction')
let clockMs = 0

beforeEach(() => {
  clockMs = 0
  setTopodLaunchBlockClockForTests(() => clockMs)
})

afterEach(() => {
  setTopodLaunchBlockClockForTests(null)
  endTopodLaunchBlockStreak(key)
})

describe('a WSL connect that ends ready', () => {
  it('ends the host’s run of launch refusals', async () => {
    expect(retryTopodLaunchBlock(key, 'M1')).toBe(true)
    clockMs += 40_000
    expect(retryTopodLaunchBlock(key, 'M1')).toBe(true)
    const launch = await deployAndLaunchWslTopod('Ubuntu', {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an adopted holder is never released.
      holder: {} as WslDistroHolder,
      createTransport: () => conn,
      readRegistryId: async () => null
    })
    expect(launch).toMatchObject({ outcome: 'ready', pid: 42 })
    // Without the reset this third refusal, 40 s after the first, would surface.
    expect(retryTopodLaunchBlock(key, 'M1')).toBe(true)
  })
})
