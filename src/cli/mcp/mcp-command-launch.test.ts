import { describe, expect, it } from 'vitest'
import { prepareMcpCommandLaunch } from './mcp-command-launch'

describe('prepareMcpCommandLaunch TOPO_USER_DATA_PATH boundary', () => {
  it('preserves TOPO_USER_DATA_PATH only for opted-in structured-session launches', () => {
    const server = { command: process.execPath, args: ['server.js'], env: {} }
    const sealedBase = {
      TOPO_STRUCTURED_SESSION: '1',
      TOPO_AGENT_SESSION_ID: 'chat-1',
      TOPO_USER_DATA_PATH: '/custom/topo-profile',
      ELECTRON_RUN_AS_NODE: '1',
      TOPO_MCP_STDIO_TARGET: '{"command":"node"}'
    }

    const bridged = prepareMcpCommandLaunch(server, process.cwd(), {
      platform: 'linux',
      baseEnv: sealedBase,
      preserveUserDataPath: true
    })
    expect(bridged.env.TOPO_USER_DATA_PATH).toBe('/custom/topo-profile')
    expect(bridged.env.TOPO_AGENT_SESSION_ID).toBe('chat-1')
    expect(bridged.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bridged.env.TOPO_MCP_STDIO_TARGET).toBeUndefined()

    // Default callers (topo mcp connect / exec) and non-structured shells still strip it.
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), { platform: 'linux', baseEnv: sealedBase }).env
        .TOPO_USER_DATA_PATH
    ).toBeUndefined()
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), {
        platform: 'linux',
        baseEnv: { TOPO_USER_DATA_PATH: '/custom/topo-profile', TOPO_STRUCTURED_SESSION: '' },
        preserveUserDataPath: true
      }).env.TOPO_USER_DATA_PATH
    ).toBeUndefined()
  })
})
