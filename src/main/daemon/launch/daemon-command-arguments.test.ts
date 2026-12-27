import { describe, expect, it } from 'vitest'
import { parseArgs } from './daemon-command-arguments'
import { buildDaemonScriptArgs } from './daemon-launched-child-spawn'

describe('daemon command arguments', () => {
  const baseOptions = {
    entryPath: '/app/out/main/daemon-entry.js',
    userDataPath: '/tmp/topo-user-data',
    socketPath: '/tmp/topo-runtime/.ho-1234abcd.sock',
    tokenPath: '/tmp/topo-runtime/.ho-1234abcd.tok',
    pidPath: '/tmp/topo-runtime/.ho-1234abcd.pid',
    launchNonce: 'nonce-handover-1',
    macosLoginSessionWatch: false
  }

  it('round-trips staged handover launch arguments through buildDaemonScriptArgs and parseArgs', () => {
    const argv = buildDaemonScriptArgs(baseOptions, '/app/topo')
    const parsed = parseArgs(argv)

    expect(parsed.socketPath).toBe(baseOptions.socketPath)
    expect(parsed.tokenPath).toBe(baseOptions.tokenPath)
    expect(parsed.pidPath).toBe(baseOptions.pidPath)
    expect(parsed.launchNonce).toBe(baseOptions.launchNonce)
    expect(parsed.entryPath).toBe(baseOptions.entryPath)
    expect(parsed.spawnerExecPath).toBe('/app/topo')
  })
})
