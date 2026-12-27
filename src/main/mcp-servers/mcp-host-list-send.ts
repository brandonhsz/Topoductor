// Sending a server from one host's MCP list to another's: each host's digests say where it's missing
// or different, the source gives it with its saved values, and the destination adds it or replaces
// its server of the same name. Sign-ins never travel: each host signs in on its own.
import { createHash, randomUUID } from 'node:crypto'
import type { BotToolInput, BotToolServer } from '../../shared/bot-tools'
import type { McpServer } from '../../shared/mcp-servers/mcp-servers'
import { BotFailureError } from '../../shared/bots/core/bot-failure-copy'
import { resolveBotToolInput, withSavedBotToolHeaders } from '../bots/tools/bot-tool-details'
import { readBotToolOAuth } from '../bots/tools/bot-tool-credentials'
import { canSeal } from '../bots/tools/bot-tool-credential-envelope'
import { classifyAddedBotTool } from '../bots/tool-oauth/bot-tool-owned-sign-in'
import {
  changeHostEntries,
  entryById,
  readHostEntries,
  storedView,
  type HostEntry
} from './mcp-host-list'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { mcpServerSettingsOf } from './mcp-host-list-launch'
import { assertNotFromPlugin, pluginMarkOf } from './mcp-plugin-server-mark'

export type McpServerDigest = { id: string; name: string; digest: string }

export type McpSendableServer = {
  config: BotToolInput
  agentsOff: string[]
  sharedProcess: boolean
  /** Topo signs in to it itself, so each host it goes to signs in again. */
  signIn: boolean
  /** Its headers come from a source this host fills per call, so they stay behind. */
  keysLeftBehind: boolean
}

export type McpReceivedServer = {
  server: McpServer
  replaced: boolean
  /** This host has no system keyring, so it saved the server without its headers. */
  keysDropped: boolean
}

/** The server with its saved header values, and whether a source fills them instead. */
function withValues(
  folder: string,
  server: BotToolServer
): { server: BotToolServer; sourced: boolean } {
  try {
    return { server: withSavedBotToolHeaders(folder, server), sourced: false }
  } catch (error) {
    if (error instanceof BotFailureError && error.data.botFailure.code === 'toolSourceManaged') {
      return { server, sourced: true }
    }
    throw error
  }
}

const sortedPairs = (values: Record<string, string> | undefined): [string, string][] =>
  Object.entries(values ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** What makes two hosts' servers the same, without the ids and credential ids each host picks. */
function comparable(entry: HostEntry, server: BotToolServer): unknown {
  const { agentsOff, sharedProcess } = mcpServerSettingsOf(entry.extras)
  const settings = { agentsOff: [...agentsOff].sort(), sharedProcess }
  return 'url' in server
    ? { url: server.url, headers: sortedPairs(server.headers), ...settings }
    : { command: server.command, args: server.args, env: sortedPairs(server.env), ...settings }
}

/** Each of this host's own servers (not a plugin's) with its digest under the caller's `nonce`. */
export async function mcpServerDigests(
  nonce: string,
  folder = mcpHostListFolder()
): Promise<McpServerDigest[]> {
  const { entries } = await readHostEntries(folder)
  return entries.flatMap((entry) => {
    if (pluginMarkOf(entry.extras)) {
      return []
    }
    const digest = createHash('sha256')
      .update(nonce)
      .update('\0')
      .update(JSON.stringify(comparable(entry, withValues(folder, entry.server).server)))
      .digest('hex')
    return [{ id: entry.id, name: entry.server.name, digest }]
  })
}

/** The server as another host adds it: its address or command with its saved values. */
export async function mcpSendableServer(
  id: string,
  folder = mcpHostListFolder()
): Promise<McpSendableServer> {
  const entry = await entryById(folder, id)
  assertNotFromPlugin(entry.extras)
  const { agentsOff, sharedProcess } = mcpServerSettingsOf(entry.extras)
  const { server, sourced } = withValues(folder, entry.server)
  const rows = (values: Record<string, string> | undefined) =>
    sortedPairs(values).map(([key, value]) => ({ key, value }))
  const signIn =
    'url' in server && server.credential !== undefined
      ? readBotToolOAuth(folder, server.credential) !== null
      : false
  return {
    config:
      'url' in server
        ? { name: server.name, url: server.url, transport: 'http', headers: rows(server.headers) }
        : { name: server.name, command: server.command, args: server.args, env: rows(server.env) },
    agentsOff,
    sharedProcess: 'command' in server && sharedProcess,
    signIn,
    keysLeftBehind: sourced
  }
}

/**
 * Adds `input` to this host's list, or replaces its server of the same name (keeping its id and
 * workspaces). The same address keeps the sign-in this host already has.
 */
export async function receiveMcpServer(
  input: BotToolInput,
  settings: { agentsOff: readonly string[]; sharedProcess: boolean },
  { signal }: { signal?: AbortSignal } = {},
  folder = mcpHostListFolder()
): Promise<McpReceivedServer> {
  let resolved = resolveBotToolInput(input)
  const keysDropped =
    'url' in resolved && Object.keys(resolved.headers ?? {}).length > 0 && !canSeal()
  if (keysDropped && 'url' in resolved) {
    const { headers: _dropped, ...rest } = resolved
    resolved = rest
  }
  const existing = (await readHostEntries(folder)).entries.find(
    (entry) => entry.server.name === resolved.name
  )
  if (existing) {
    assertNotFromPlugin(existing.extras)
  }
  const keptSignIn =
    existing &&
    'url' in existing.server &&
    'url' in resolved &&
    existing.server.credential &&
    Object.keys(resolved.headers ?? {}).length === 0 &&
    readBotToolOAuth(folder, existing.server.credential)?.url === resolved.url
      ? existing.server.credential
      : undefined
  const classified = keptSignIn
    ? { server: { ...resolved, credential: keptSignIn } }
    : await classifyAddedBotTool(resolved, signal)
  signal?.throwIfAborted()
  const freshId: string = randomUUID()
  let written: { id: string; replaced: boolean } = { id: freshId, replaced: false }
  await changeHostEntries(
    folder,
    (entries) => {
      const previous = entries.find((entry) => entry.server.name === resolved.name)
      if (previous) {
        assertNotFromPlugin(previous.extras)
      }
      const { sharedProcess: _shared, agentsOff: _off, ...kept } = previous?.extras ?? {}
      const extras = {
        ...kept,
        id: previous?.id ?? freshId,
        ...(settings.agentsOff.length > 0 ? { agentsOff: [...new Set(settings.agentsOff)] } : {}),
        ...('command' in classified.server && settings.sharedProcess ? { sharedProcess: true } : {})
      }
      const next: HostEntry = { server: classified.server, extras, id: extras.id }
      written = { id: extras.id, replaced: previous !== undefined }
      return previous
        ? entries.map((entry) => (entry === previous ? next : entry))
        : [...entries, next]
    },
    {
      ...('signIn' in classified && classified.signIn ? { credentials: classified.signIn } : {}),
      replaceSignInWithHeaders: true
    }
  )
  return { server: await storedView(folder, written.id), replaced: written.replaced, keysDropped }
}
