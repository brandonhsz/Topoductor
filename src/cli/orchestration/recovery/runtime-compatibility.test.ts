import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolvePackagedWindowsCompatibilityCommand } from './runtime-compatibility'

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

  it('still refuses anything that is not the Topo launcher', () => {
    vi.stubEnv('TOPO_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('TOPO_CLI_COMMAND', 'C:\\Tools\\topo-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})
