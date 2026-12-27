import { expect, it, vi } from 'vitest'
import {
  dropForeignTerminalHandle,
  resolveFencedRuntimeSource,
  RuntimeSourceFence
} from './runtime-source-fence'

const windowsStamp = {
  sourceId: 'install-win',
  incarnation: 'runtime-win',
  profilePath: 'C:\\Users\\u\\AppData\\Roaming\\topo'
}

function paneEnv(): Record<string, string | undefined> {
  return {
    TOPO_TERMINAL_HANDLE: 'term_win',
    TOPO_RUNTIME_SOURCE_ID: windowsStamp.sourceId,
    TOPO_RUNTIME_SOURCE_INCARNATION: windowsStamp.incarnation,
    TOPO_RUNTIME_SOURCE_PROFILE_PATH: windowsStamp.profilePath
  }
}

it('does not fence a guest CLI to the Windows runtime that stamped its pane (#49580)', async () => {
  const linuxProfile = '/home/u/.config/topo'
  const expected = resolveFencedRuntimeSource(windowsStamp, linuxProfile, linuxProfile, 'linux')
  const probe = vi.fn()
  const fence = new RuntimeSourceFence(expected, probe)
  const metadata = {
    runtimeId: 'runtime-guest',
    pid: 1,
    transports: [],
    authToken: null,
    startedAt: 0
  }

  await expect(fence.check(metadata, 'terminal.list')).resolves.toBeUndefined()
  expect(probe).not.toHaveBeenCalled()
})

it('keeps the handle for a Windows CLI on the runtime that stamped its pane', () => {
  const env = paneEnv()
  dropForeignTerminalHandle(env, () => windowsStamp.profilePath, 'win32')

  expect(env.TOPO_TERMINAL_HANDLE).toBe('term_win')
})
