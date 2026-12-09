import { beforeEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({
  readMcpSendableServer: vi.fn(),
  receiveMcpServer: vi.fn(),
  readMcpServerDigests: vi.fn(),
  removeMcpServer: vi.fn(),
  isMcpMethodMissing: vi.fn((error: unknown) => error === 'missing')
}))
vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => client)

import {
  mcpHostPresenceOf,
  readMcpHostDigests,
  removeMcpServerFromHost,
  sendMcpServerToHost
} from './mcp-server-send-to-hosts'

const LOCAL = { kind: 'local' } as const
const REMOTE = { kind: 'environment', environmentId: 'mini' } as const
const sendable = {
  config: {
    name: 'sentry',
    url: 'https://mcp.sentry.dev/mcp',
    transport: 'http' as const,
    headers: [{ key: 'authorization', value: 'secret' }]
  },
  agentsOff: ['grok'],
  sharedProcess: false,
  signIn: false,
  keysLeftBehind: false
}

beforeEach(() => {
  vi.clearAllMocks()
  client.readMcpSendableServer.mockResolvedValue(sendable)
  client.receiveMcpServer.mockResolvedValue({
    server: { id: 'there' },
    replaced: false,
    keysDropped: false
  })
})

describe('sending an MCP server to another host', () => {
  it('reads where the server stands on a host by its name and digest', () => {
    const digests = [{ id: 'a', name: 'sentry', digest: 'd1' }]
    expect(mcpHostPresenceOf('linear', 'd1', digests)).toEqual({ kind: 'missing' })
    expect(mcpHostPresenceOf('sentry', 'd1', digests)).toEqual({ kind: 'same', id: 'a' })
    expect(mcpHostPresenceOf('sentry', 'd2', digests)).toEqual({ kind: 'different', id: 'a' })
  })

  it('tells an older host from one it can’t reach', async () => {
    client.readMcpServerDigests.mockRejectedValueOnce('missing')
    expect(await readMcpHostDigests(REMOTE, 'n')).toBe('outdated')
    client.readMcpServerDigests.mockRejectedValueOnce(new Error('offline'))
    expect(await readMcpHostDigests(REMOTE, 'n')).toBe('unreachable')
  })

  it('sends the saved values only when asked', async () => {
    expect((await sendMcpServerToHost(LOCAL, 'id', REMOTE, true)).keysSent).toBe(true)
    expect(client.receiveMcpServer).toHaveBeenLastCalledWith(REMOTE, sendable)

    expect((await sendMcpServerToHost(LOCAL, 'id', REMOTE, false)).keysSent).toBe(false)
    expect(client.receiveMcpServer.mock.lastCall?.[1].config.headers).toEqual([])
  })

  it('keeps what a host had before removing it, so Undo can put it back', async () => {
    expect(await removeMcpServerFromHost(REMOTE, 'there')).toBe(sendable)
    expect(client.removeMcpServer).toHaveBeenCalledWith(REMOTE, 'there')
  })
})
