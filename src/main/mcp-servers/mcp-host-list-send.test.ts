import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { useBotToolCredentialsRoot } from '../bots/tools/bot-tool-credentials'
import { botToolsPath } from '../bots/tools/bot-tools-file'
import { listMcpServers, setMcpServerAgentEnabled, setMcpServerWorkspaces } from './mcp-host-list'
import { addMcpServers } from './mcp-host-list-add'
import { mcpSendableServer, mcpServerDigests, receiveMcpServer } from './mcp-host-list-send'

const SECRET = 'sk-live-secret-value'
const NONCE = 'nonce-abcdefghijklmnop'
const dirs: string[] = []
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}
const sealing = (available: boolean) => ({
  isEncryptionAvailable: () => available,
  encryptString: (text: string) => Buffer.from(`sealed(${text})`, 'utf8'),
  decryptString: (cipher: Buffer) => cipher.toString('utf8').replace(/^sealed\((.*)\)$/, '$1'),
  describeProtectionGap: () => null
})
const sentry = {
  name: 'sentry',
  url: 'https://mcp.sentry.dev/mcp',
  transport: 'http' as const,
  headers: { authorization: SECRET }
}
const digestOf = async (folder: string, nonce = NONCE) =>
  (await mcpServerDigests(nonce, folder)).find((server) => server.name === 'sentry')?.digest

beforeEach(() => {
  useBotToolCredentialsRoot(tempDir('mcp-send-credentials-'))
  setSecretStore(sealing(true))
})
afterEach(() => {
  useBotToolCredentialsRoot(null)
  _resetSecretStoreForTests()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('sending a server between hosts’ MCP lists', () => {
  it('gives the server with its saved values and agents, and the other host stores them sealed', async () => {
    const from = tempDir('mcp-send-from-')
    const to = tempDir('mcp-send-to-')
    const [added] = await addMcpServers([sentry], { nameGiven: true }, from)
    await setMcpServerAgentEnabled(added.id, 'grok', false, from)

    const sendable = await mcpSendableServer(added.id, from)
    expect(sendable).toMatchObject({
      config: {
        name: 'sentry',
        url: sentry.url,
        headers: [{ key: 'authorization', value: SECRET }]
      },
      agentsOff: ['grok'],
      signIn: false,
      keysLeftBehind: false
    })
    expect(await digestOf(to)).toBeUndefined()

    const received = await receiveMcpServer(sendable.config, sendable, {}, to)
    expect(received).toMatchObject({ replaced: false, keysDropped: false })
    expect(received.server.agentsOff).toEqual(['grok'])
    expect(readFileSync(botToolsPath(to), 'utf8')).not.toContain(SECRET)
    expect(await digestOf(to)).toBe(await digestOf(from))
    expect(await digestOf(to, 'another-nonce-abcdefgh')).not.toBe(await digestOf(to))
  })

  it('replaces the other host’s server of the same name, keeping its id and workspaces', async () => {
    const from = tempDir('mcp-send-from-')
    const to = tempDir('mcp-send-to-')
    const [source] = await addMcpServers([sentry], { nameGiven: true }, from)
    const [old] = await addMcpServers(
      [{ ...sentry, headers: { authorization: 'old-key' } }],
      { nameGiven: true },
      to
    )
    const onlyHere = { later: false, on: ['repo-1'], off: [] }
    await setMcpServerWorkspaces(old.id, onlyHere, { folder: to })
    expect(await digestOf(to)).not.toBe(await digestOf(from))

    const sendable = await mcpSendableServer(source.id, from)
    const received = await receiveMcpServer(sendable.config, sendable, {}, to)

    expect(received.replaced).toBe(true)
    expect(received.server.id).toBe(old.id)
    expect(received.server.workspaces).toEqual(onlyHere)
    expect(await listMcpServers(to)).toHaveLength(1)
    expect(await digestOf(to)).toBe(await digestOf(from))
  })

  it('saves the server without its headers on a host that can’t seal them', async () => {
    const from = tempDir('mcp-send-from-')
    const to = tempDir('mcp-send-to-')
    const [source] = await addMcpServers([sentry], { nameGiven: true }, from)
    const sendable = await mcpSendableServer(source.id, from)

    setSecretStore(sealing(false))
    const received = await receiveMcpServer(sendable.config, sendable, {}, to)

    expect(received.keysDropped).toBe(true)
    expect(readFileSync(botToolsPath(to), 'utf8')).not.toContain(SECRET)
  })

  it('sends a command server’s environment and shared process', async () => {
    const from = tempDir('mcp-send-from-')
    const to = tempDir('mcp-send-to-')
    const [source] = await addMcpServers(
      [{ name: 'postgres', command: 'npx', args: ['-y', 'pg'], env: { PGPASSWORD: SECRET } }],
      { nameGiven: true },
      from
    )
    const sendable = await mcpSendableServer(source.id, from)
    expect(sendable.config).toMatchObject({ env: [{ key: 'PGPASSWORD', value: SECRET }] })

    const received = await receiveMcpServer(
      sendable.config,
      { ...sendable, sharedProcess: true },
      {},
      to
    )
    expect(received.server).toMatchObject({ transport: 'command', sharedProcess: true })
  })
})
