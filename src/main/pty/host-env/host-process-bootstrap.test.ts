import { expect, it } from 'vitest'
import {
  bootstrapHostProcess,
  claimHostMallocTunables,
  dropInheritedTopoIdentityEnv,
  dropInheritedWin32OpenSshPosixFdStateEnv,
  withHostProcessBootstrap
} from './host-process-bootstrap'

it('rejects copied and expired tokens before changing the host environment', () => {
  const env = {
    TOPO_PANE_KEY: 'pane',
    TOPO_HOST_MALLOC_TUNABLES: 'host',
    GLIBC_TUNABLES: 'host',
    c28fc6f98a2c44abbbd89d6a3037d0d9_POSIX_FD_STATE: 'stale'
  }
  const original = { ...env }
  const expired = withHostProcessBootstrap(
    'daemon-entry',
    (host) => {
      expect(() => dropInheritedTopoIdentityEnv({ ...host })).toThrow()
      expect(() => claimHostMallocTunables({ ...host })).toThrow()
      expect(() => dropInheritedWin32OpenSshPosixFdStateEnv({ ...host }, 'win32')).toThrow()
      return host
    },
    env
  )
  expect(() => dropInheritedTopoIdentityEnv(expired)).toThrow()
  expect(() => claimHostMallocTunables(expired)).toThrow()
  expect(() => dropInheritedWin32OpenSshPosixFdStateEnv(expired, 'win32')).toThrow()
  expect(env).toEqual(original)
})

it('drops Win32-OpenSSH POSIX_FD_STATE case-insensitively on Windows only', () => {
  const winEnv: NodeJS.ProcessEnv = {
    PATH: 'C:\\Windows\\System32',
    C28FC6F98A2C44ABBBD89D6A3037D0D9_posix_fd_state: 'stale',
    TOPO_CUSTOM_HOOK_PATH: '/hook/custom/claude/work',
    OTHER_POSIX_FD_STATE: 'keep'
  }
  bootstrapHostProcess('topod-main', winEnv, 'win32')
  expect(winEnv).toEqual({
    PATH: 'C:\\Windows\\System32',
    OTHER_POSIX_FD_STATE: 'keep'
  })

  const linuxEnv: NodeJS.ProcessEnv = {
    c28fc6f98a2c44abbbd89d6a3037d0d9_POSIX_FD_STATE: 'keep-on-posix'
  }
  bootstrapHostProcess('topod-main', linuxEnv, 'linux')
  expect(linuxEnv).toEqual({
    c28fc6f98a2c44abbbd89d6a3037d0d9_POSIX_FD_STATE: 'keep-on-posix'
  })
})
