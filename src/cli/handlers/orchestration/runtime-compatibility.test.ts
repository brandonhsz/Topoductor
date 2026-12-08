import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveCompatibilityCliCommand,
  resolvePackagedWindowsCompatibilityCommand
} from './runtime-compatibility'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolvePackagedWindowsCompatibilityCommand', () => {
  it('accepts the packaged launcher path a shared tool process publishes', () => {
    vi.stubEnv('TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv(
      'TOPO_CLI_COMMAND',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\topo\\resources\\bin\\topo.exe'
    )
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('topo')
  })

  it('accepts a POSIX topo-ide path', () => {
    vi.stubEnv('TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('TOPO_CLI_COMMAND', '/opt/stably-topo/topo-ide')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('topo-ide')
  })

  it('accepts mixed-case Windows executable basenames', () => {
    vi.stubEnv('TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('TOPO_CLI_COMMAND', 'C:\\Program Files\\Topo\\resources\\bin\\Topo.exe')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('topo')
  })

  it('still refuses anything that is not the Topo launcher', () => {
    vi.stubEnv('TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('TOPO_CLI_COMMAND', 'C:\\Tools\\topo-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})

describe('resolveCompatibilityCliCommand', () => {
  it('names a dev launcher path as topo-dev', () => {
    vi.stubEnv('TOPO_CLI_COMMAND', '/home/alice/topo/out/topo-dev')
    expect(resolveCompatibilityCliCommand()).toBe('topo-dev')
  })
})
