// What one host's MCP list sends another: digests to compare them, a server with its saved values,
// and what the receiving host made of it.
import type { BotToolInput } from '../bot-tools'
import type { McpServer } from './mcp-servers'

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
