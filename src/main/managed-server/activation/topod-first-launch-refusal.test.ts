// A first server the slot guard refuses must keep that refusal typed: Add offers to set old files aside from it.
import { afterEach, expect, it, vi } from 'vitest'
import {
  UNVERIFIABLE_TOPOD_TERMINAL_CENSUS,
  type TopodTerminalCensus
} from '#shared/remote-runtime/topod-lifecycle/topod-terminal-census'
import type * as ExecCommandModule from '../../ssh/remote-exec/remote-exec-command'
import { sshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { TopodHostTransport } from '../install/topod-host-transport'
import { WslTopodLaunchDeferredError } from '../../wsl/topod/connection/wsl-topod-connection-errors'
import { offersSetAsideLeftovers } from '../../wsl/topod/wsl-topod-set-aside-leftovers'
import { emptyTopodActivationRecord } from './topod-activation-record'
import { FakeTopodHost, NEW } from './topod-activation-host-test-harness'
import { activateInstalledTopod } from './topod-installed-activation'

const guest = vi.hoisted((): { host: FakeTopodHost | null } => ({ host: null }))
vi.mock('../../ssh/remote-exec/remote-exec-command', async (original) => ({
  ...(await original<typeof ExecCommandModule>()),
  execCommand: async (_conn: unknown, command: string) => {
    if (command.includes('nohup')) {
      throw sshCommandExitError(
        command,
        1,
        'TOPOD_LAUNCH_BLOCKED\nTOPOD_LAUNCH_BLOCKED_REASON=U:UNKNOWN\n'
      )
    }
    return guest.host?.exec(command)
  }
}))
vi.mock('./topod-candidate-preflight', () => ({
  preflightTopodCandidate: async () => ({ hostDaemonProtocols: undefined })
}))
vi.mock('../install/topod-local-build-hash', () => ({
  computeLocalTopodBuildHash: () => 'abc123def4567890'
}))
vi.mock('../host-state/topod-snapshot-room', async (original) => ({
  ...(await original<object>()),
  topodSnapshotRoomRefusal: async () => null
}))

const nothingRuns: TopodTerminalCensus = {
  ...UNVERIFIABLE_TOPOD_TERMINAL_CENSUS,
  liveSessions: 0,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
}

afterEach(() => vi.restoreAllMocks())

it('a refused first Add offers to set old server files aside', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  guest.host = new FakeTopodHost()
  const result = await activateInstalledTopod(
    {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the simulated host answers every command.
      conn: {} as TopodHostTransport,
      host: getRemoteHostPlatform('linux-x64'),
      remoteHome: '/home/u',
      nodePath: '/usr/bin/node',
      userDataDir: '/home/u/.topo',
      bindHost: '127.0.0.1',
      port: 7777,
      localTopodDir: '/tmp/topod',
      census: nothingRuns,
      censusRecord: emptyTopodActivationRecord(),
      recountCensus: async () => nothingRuns,
      releaseIncumbentAdmission: async () => {}
    },
    NEW,
    `/home/u/.topo-remote/topod-${NEW}`,
    { retain: () => {}, retainOnError: () => {}, recovered: () => {} }
  )
  if (result.outcome !== 'installed-not-activated') {
    throw new Error(`the launch was not refused: ${JSON.stringify(result)}`)
  }
  const error = new WslTopodLaunchDeferredError({
    outcome: 'deferred',
    distro: 'Ubuntu',
    candidateVersion: NEW,
    code: result.code,
    reason: result.reason,
    forceable: false,
    ...(result.launchBlocked ? { launchBlocked: result.launchBlocked } : {})
  })
  expect(offersSetAsideLeftovers(error)).toBe(true)
})
