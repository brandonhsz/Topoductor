// @topo-isolated-worker -- vi.mock stands in for the guest and every deploy step.
// A connect whose server lacks the distro's registry id restarts it, also right after installing it.
import { beforeEach, expect, it, vi } from 'vitest'
import type { TopodHostTransport } from '../../../managed-server/install/topod-host-transport'
import { UNVERIFIABLE_TOPOD_TERMINAL_CENSUS } from '#shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type { WslDistroHolder } from '../../discovery/wsl-distro-holder-types'
import { deployAndLaunchWslTopod } from '../wsl-topod-deploy'
import type { readWslTopodIncumbent } from '../wsl-topod-incumbent'

const VERSION = '0.1.0+aa01'
const DISTRO_ID = '11111111-2222-3333-4444-555555555555'

const guest = vi.hoisted((): { active: string | null; serverId: string | null; stops: number } => ({
  active: null,
  serverId: null,
  stops: 0
}))

vi.mock('#shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0', getPath: () => '/tmp/topo-user-data' })
}))
vi.mock('../wsl-topod-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: {
      activationRecord: { active: guest.active },
      serverTarget: {},
      host: { os: 'linux' },
      remoteHome: '/home/u'
    },
    connectState: null,
    launchIdentity: { holder: 'adopted', linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../../managed-server/lifecycle/topod-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedTopodSlot: () => ({}),
  managedTopodInstallDir: () => '/home/u/.topo-remote/topod'
}))
vi.mock('./wsl-topod-connect-state-snapshot', () => ({
  wslTopodConnectStateHints: () => ({
    instanceLock: () => undefined,
    deployPreRead: () => undefined
  })
}))
vi.mock('../../../managed-server/activation/topod-activation-recovery', () => ({
  recoverInterruptedTopodActivation: async () => ({ outcome: 'none' })
}))
vi.mock('../../../managed-server/activation/topod-activation-record-store', async (original) => ({
  ...(await original<object>()),
  readTopodActivationRecord: async () => ({ active: guest.active })
}))
vi.mock('../wsl-topod-instance-adoption', () => ({
  adoptUnrecordedWslTopod: async () => ({ outcome: 'none' })
}))
vi.mock('../wsl-topod-install-refusal', () => ({ refuseUninstalled: async () => {} }))
vi.mock('../../../topod/artifact-slots/topod-artifact-materializer', () => ({
  materializeTopodArtifact: async () => '/tmp/topod'
}))
vi.mock('../../../managed-server/install/topod-local-build-hash', async (original) => ({
  ...(await original<object>()),
  computeLocalTopodBuildHash: () => 'aa01'
}))
vi.mock('../../../managed-server/install/remote-versioned-install', async (original) => ({
  ...(await original<object>()),
  readLocalFullVersion: () => '0.1.0+aa01'
}))
vi.mock('../../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves', () => ({
  isWslMoveUnderwayOnHost: () => false
}))
vi.mock('../wsl-topod-update-admission', async (original) => ({
  ...(await original<object>()),
  admitWslTopodLaunch: async ({ record }: { record: object }) => record
}))
vi.mock('../wsl-topod-one-fence-deploy', () => ({
  deployWslTopodWithOneFence: async () => {
    const outcome = guest.active ? 'already-active' : 'activated'
    guest.active = '0.1.0+aa01'
    return { deployed: { outcome, fullVersion: '0.1.0+aa01' }, woken: true }
  }
}))
vi.mock('../wsl-topod-version-gc-memo', () => ({ pruneWslTopodVersionsUntilClean: async () => {} }))
vi.mock('../../../managed-server/activation/topod-active-readiness', async (original) => ({
  ...(await original<object>()),
  assertActiveTopodLive: () => {},
  activeTopodReadinessFromOutput: () => ({ boundEndpoint: null })
}))
// The guest's answer to the serving probe: alive, ready, its pid, and how it was started.
vi.mock('../../../managed-server/install/topod-remote-runtime-control', async (original) => ({
  ...(await original<object>()),
  execTopodRemote: async () => {
    const end = '\n__TOPO_ACTIVE_PROBE_END__\n'
    const id = guest.serverId ? `TOPO_WSL_DISTRO_GUID=${guest.serverId}\n` : ''
    return `LIVE${end}{}${end}77\n__TOPO_WSL_HOST_LAUNCH__\n${id}`
  }
}))
vi.mock('../../../managed-server/lifecycle/topod-idle-restart-stop', () => ({
  stopIdleTopodForRestart: async () => {
    guest.stops += 1
    return { state: 'retired', version: '0.1.0+aa01' }
  }
}))
vi.mock('../../../managed-server/lifecycle/topod-managed-wake', async (original) => ({
  ...(await original<object>()),
  wakeStoppedManagedTopod: async () => {
    guest.serverId = '11111111-2222-3333-4444-555555555555'
    return { outcome: 'started' }
  }
}))

// As the real count: a record that names no active server cannot be counted.
const readIncumbent: typeof readWslTopodIncumbent = async ({ context }) => ({
  census: {
    ...UNVERIFIABLE_TOPOD_TERMINAL_CENSUS,
    ...(context.activationRecord.active === VERSION
      ? { liveSessions: 0, inProcessSessions: 0, chatSessions: 0, answered: true }
      : {})
  },
  readiness: null,
  recount: async () => UNVERIFIABLE_TOPOD_TERMINAL_CENSUS,
  releaseAdmission: async () => {}
})

function connect(distro: string, ...registryReads: (string | null)[]) {
  const transport = {
    getTarget: () => ({ kind: 'wsl', id: `wsl:${distro}`, distro, label: distro })
  }
  return deployAndLaunchWslTopod(distro, {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an adopted holder is never released.
    holder: {} as WslDistroHolder,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps only name the target.
    createTransport: () => transport as unknown as TopodHostTransport,
    readRegistryId: async () => registryReads.shift() ?? null,
    readIncumbent
  })
}

beforeEach(() => {
  Object.assign(guest, { active: null, serverId: null, stops: 0 })
})

it('restarts the server it just installed when that one started without the id', async () => {
  const launch = await connect('Fresh', null, DISTRO_ID)
  expect(launch).toMatchObject({ outcome: 'ready', distroId: DISTRO_ID })
  expect(launch).not.toHaveProperty('deferredUpdate')
  expect(guest).toMatchObject({ stops: 1, serverId: DISTRO_ID })
})

it('leaves a server alone that was started with the id', async () => {
  Object.assign(guest, { active: VERSION, serverId: DISTRO_ID })
  expect(await connect('Healthy', DISTRO_ID)).toMatchObject({ outcome: 'ready' })
  expect(guest.stops).toBe(0)
})
