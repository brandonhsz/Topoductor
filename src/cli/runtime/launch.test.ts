import type * as ChildProcess from 'node:child_process'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() =>
  vi.fn(
    (_command: string, _args: string[], _options: { cwd?: string; env?: NodeJS.ProcessEnv }) => ({
      once: vi.fn(),
      unref: vi.fn()
    })
  )
)
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcess>()),
  spawn: spawnMock
}))

import { launchTopoApp } from './launch'

describe('launchTopoApp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    spawnMock.mockClear()
  })

  it('does not start the app in the caller terminal directory', () => {
    // A worktree terminal that later deletes its worktree must not leave the app without a cwd.
    vi.spyOn(process, 'cwd').mockReturnValue('/home/me/repo/worktrees/deleted-later')
    vi.stubEnv('TOPO_OPEN_COMMAND', '')
    vi.stubEnv('TOPO_APP_EXECUTABLE', '/opt/topo/topo')
    vi.stubEnv('TOPO_USER_DATA_PATH', '/tmp/topo-launch-test-profile')

    launchTopoApp()

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const { cwd } = spawnMock.mock.calls[0][2]
    expect(cwd).toEqual(expect.any(String))
    expect(cwd).not.toBe('/home/me/repo/worktrees/deleted-later')
  })

  it('keeps the WSL bridge caller context out of the app and its terminals', () => {
    vi.stubEnv('TOPO_OPEN_COMMAND', '')
    vi.stubEnv('TOPO_APP_EXECUTABLE', '/opt/topo/topo')
    vi.stubEnv('TOPO_USER_DATA_PATH', '/tmp/topo-launch-test-profile')
    vi.stubEnv('TOPO_CLI_CWD', '/home/me/repo')
    vi.stubEnv('TOPO_CLI_WSL_DISTRO', 'Ubuntu')

    launchTopoApp()

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const { env } = spawnMock.mock.calls[0][2]
    expect(env).not.toHaveProperty('TOPO_CLI_CWD')
    expect(env).not.toHaveProperty('TOPO_CLI_WSL_DISTRO')
    expect(env?.TOPO_USER_DATA_PATH).toBe(resolve('/tmp/topo-launch-test-profile'))
  })
})
