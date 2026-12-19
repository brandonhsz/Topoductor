// @topo-isolated-worker -- vi.mock stands in for the deploy's distro hold, recovery and install steps.
// #49559: the launch connect never installs a server, never keeps a distro held for one, and its
// refusal is quiet so the host stays neutral.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { isQuietConnectFailure, WslTopodNotInstalledError } from './wsl-topod-connection-errors'
import { wslConnectDeploySpawns } from './wsl-topod-connect-stop-fence'
import { deployAndLaunchWslTopod } from './wsl-topod-deploy'
import { TopodLaunchBlockedError } from '../../managed-server/activation/topod-launch-blocked'
import { retryableConnectFailure } from '../host-lifecycle/wsl-host-connect-failure'

type Steps = {
  held: 'spawned' | 'adopted'
  active: string | null
  materialize: ReturnType<typeof vi.fn>
  recovery: object
}
const steps = vi.hoisted((): Steps => ({
  held: 'spawned',
  active: null,
  materialize: vi.fn(async () => '/tmp/topod'),
  recovery: { outcome: 'none' }
}))
vi.mock('./wsl-topod-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: steps.active }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: steps.held, linuxUser: null, defaultLinuxUser: null }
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
  recoverInterruptedTopodActivation: async () => steps.recovery
}))
vi.mock('./wsl-topod-instance-adoption', () => ({
  adoptUnrecordedWslTopod: async () => ({ outcome: 'none' })
}))
vi.mock('../../topod/artifact-slots/topod-artifact-materializer', () => ({
  materializeTopodArtifact: steps.materialize
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps never use it
const transport = {} as TopodHostTransport

function holder(): { holder: WslDistroHolder; release: ReturnType<typeof vi.fn> } {
  const release = vi.fn(async () => ({ state: 'none' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal only releases
  return { holder: { release } as unknown as WslDistroHolder, release }
}

const deploy = (fake: WslDistroHolder) =>
  deployAndLaunchWslTopod('Ubuntu', {
    holder: fake,
    requireInstalled: true,
    createTransport: () => transport,
    readRegistryId: async () => null
  })

beforeEach(() => {
  steps.held = 'spawned'
  steps.active = null
  steps.materialize.mockClear()
  steps.recovery = { outcome: 'none' }
})

describe('launch connect whose interrupted-activation relaunch the slot guard refuses', () => {
  it('rethrows the typed refusal, so a lasting one ends the reconnect ladder at once', async () => {
    const launchBlocked = new TopodLaunchBlockedError('S2', false, { context: 'recovery' })
    steps.recovery = {
      outcome: 'refused',
      verdict: 'unverifiable',
      code: 'topod_recovery_launch_blocked',
      reason: launchBlocked.message,
      launchBlocked
    }
    const error = await deploy(holder().holder).catch((caught: unknown) => caught)
    expect(error).toBe(launchBlocked)
    expect(retryableConnectFailure('Ubuntu', error)).toBe(launchBlocked)
  })
})

describe('launch connect install refusal', () => {
  it('refuses before materializing anything and lets go of the holder it spawned', async () => {
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslTopodNotInstalledError)
    expect(steps.materialize).not.toHaveBeenCalled()
    expect(fake.release).toHaveBeenCalledWith('Ubuntu')
  })

  it('keeps a holder it only adopted: that one predates this connect', async () => {
    steps.held = 'adopted'
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslTopodNotInstalledError)
    expect(fake.release).not.toHaveBeenCalled()
  })

  it('is quiet, and rides with a no-boot connect into its deploy options', () => {
    expect(isQuietConnectFailure(new WslTopodNotInstalledError('Ubuntu'))).toBe(true)
    const spawns = wslConnectDeploySpawns(
      'Ubuntu',
      transport,
      {},
      { requireRunning: async () => true, requireInstalled: true }
    )
    expect(spawns.options.requireInstalled).toBe(true)
    spawns.dispose()
    expect(wslConnectDeploySpawns('Ubuntu', transport, {}, {}).options.requireInstalled).toBe(
      undefined
    )
  })
})

describe('Add progress stages', () => {
  it('never says the distro is starting: an Add reports a real boot before the deploy runs', async () => {
    const onStage = vi.fn()
    await expect(
      deployAndLaunchWslTopod('Ubuntu', {
        holder: holder().holder,
        requireInstalled: true,
        createTransport: () => transport,
        readRegistryId: async () => null,
        onStage
      })
    ).rejects.toBeInstanceOf(WslTopodNotInstalledError)
    expect(onStage).not.toHaveBeenCalledWith('starting-distro')
  })
})
