// @topo-isolated-worker -- vi.mock stands in for the distro, the saved host and the deploy steps before the launch.
// #80537: only the user's confirmed click may set files aside, so its flag is followed from the renderer's request to the launch command.
import { beforeEach, expect, it, vi } from 'vitest'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import { launchTopodAndAwaitReadiness } from '../../managed-server/install/topod-remote-runtime-control'
import { UNVERIFIABLE_TOPOD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { WslTopodConnectionManager } from '../topod/wsl-topod-connection'
import { WslHostService } from './wsl-host-service'
import { wslHostConnectOptions } from './wsl-host-connect-request'

const launches = vi.hoisted((): { commands: string[]; hold: Promise<void> | null } => ({
  commands: [],
  hold: null
}))

vi.mock('./wsl-host-connection-record', async (original) => ({
  ...(await original<object>()),
  readWslHostRecordsQuietly: async () => [
    {
      kind: 'wsl',
      distro: 'Ubuntu',
      environmentId: 'wsl:Ubuntu',
      localPort: 1,
      remotePort: 2,
      createdAt: 1
    }
  ]
}))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0', getPath: () => '/tmp/topo-user-data' })
}))
vi.mock('../discovery/wsl-distro-holder', () => ({
  createWslDistroHolder: () => ({ ensureHeld: async () => {} })
}))
vi.mock('../topod/wsl-topod-liveness-wiring', () => ({
  createWslTopodLivenessSupervisor: ({ manager }: { manager: WslTopodConnectionManager }) => ({
    connect: (distro: string, options: object) => manager.ensure(distro, options),
    heldLaunchRefusal: () => null,
    forgetLaunchRefusal: () => {},
    isSettling: () => false
  })
}))
vi.mock('../topod/wsl-topod-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: null }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: 'adopted', linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/activation/topod-activation-recovery', () => ({
  recoverInterruptedTopodActivation: async () => ({ outcome: 'none' })
}))
vi.mock('../topod/wsl-topod-instance-adoption', () => ({
  adoptUnrecordedWslTopod: async () => ({ outcome: 'none' })
}))
vi.mock('../topod/wsl-topod-install-refusal', () => ({ refuseUninstalled: async () => {} }))
vi.mock('../../topod/artifact-slots/topod-artifact-materializer', () => ({
  materializeTopodArtifact: async () => '/tmp/topod'
}))
vi.mock('../../managed-server/install/remote-versioned-install', async (original) => ({
  ...(await original<object>()),
  readLocalFullVersion: () => '0.1.0'
}))
vi.mock('../../ssh/remote-exec/remote-exec-command', async (original) => ({
  ...(await original<object>()),
  execCommand: async (_conn: object, command: string) => {
    launches.commands.push(command)
    await launches.hold
    throw new Error('launch recorded')
  }
}))
vi.mock('../../managed-server/install/topod-remote-deploy', () => ({
  deployTopod: async ({ conn }: { conn: TopodHostTransport }) =>
    await launchTopodAndAwaitReadiness(
      { conn, host: getRemoteHostPlatform('linux-x64') },
      {
        remoteInstallDir: '/home/u/.topo-remote/topod-1',
        nodePath: '/usr/bin/node',
        fullVersion: '0.1.0',
        userDataDir: '/home/u/.topo',
        bindHost: '127.0.0.1',
        port: 6800,
        activationRoot: '/home/u/.topo-remote'
      }
    )
}))

const { createWslHostConnector } = await import('./wsl-host-connector')

function service(): WslHostService {
  const host = new WslHostService({
    userDataPath: () => '/profile',
    isEnabled: () => true,
    hasServerFiles: () => true,
    publish: () => {},
    pairingChanged: () => {},
    ready: () => {},
    removed: () => {},
    deferUntilRunning: () => {}
  })
  host.attach(
    createWslHostConnector({
      userDataPath: '/profile',
      onChange: () => {},
      hasUserVisibleWork: () => true,
      isKnownDistro: () => true,
      runtime: {
        isReady: async () => false,
        call: async () => null,
        census: async () => UNVERIFIABLE_TOPOD_TERMINAL_CENSUS
      },
      isEnabled: () => true
    })
  )
  return host
}

const setsFilesAside = (command: string): boolean => command.includes('topod_set_aside &&')

beforeEach(() => {
  launches.commands = []
  launches.hold = null
})

it.each([
  ['the confirmed click', true, true],
  ['no flag', undefined, false],
  ['a truthy value that is not true', 1, false],
  ['the text true', 'true', false]
])('launches for %s', async (_label, setAsideLeftovers, setsAside) => {
  const request = wslHostConnectOptions({ setAsideLeftovers })
  await expect(service().connect('wsl:Ubuntu', request)).rejects.toThrow()
  expect(launches.commands.map(setsFilesAside)).toEqual([setsAside])
})

it('runs a set-aside connect of its own behind a pending ordinary one', async () => {
  let finishFirst = (): void => {}
  launches.hold = new Promise((resolve) => (finishFirst = resolve))
  const host = service()
  const ordinary = host.connect('wsl:Ubuntu', wslHostConnectOptions({}))
  await vi.waitFor(() => expect(launches.commands).toHaveLength(1))
  const setAside = host.connect('wsl:Ubuntu', wslHostConnectOptions({ setAsideLeftovers: true }))
  finishFirst()
  await Promise.allSettled([ordinary, setAside])
  expect(launches.commands.map(setsFilesAside)).toEqual([false, true])
})
