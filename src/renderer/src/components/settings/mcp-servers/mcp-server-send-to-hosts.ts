// Sending one server from the host Settings shows to the user's other hosts: where it's missing,
// different or the same (by digests under one nonce, so no saved value leaves a host to compare),
// and the send or removal itself. A host is matched by the server's name; ids are each host's own.
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { BotToolInput } from '../../../../../shared/bot-tools'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  isMcpMethodMissing,
  readMcpSendableServer,
  readMcpServerDigests,
  receiveMcpServer,
  removeMcpServer,
  type McpReceivedServer,
  type McpSendableServer,
  type McpServerDigest
} from '@/runtime/mcp-servers/mcp-servers-client'

export type McpSendHost = { key: string; name: string; target: RuntimeClientTarget }

export type McpHostPresence =
  | { kind: 'checking' }
  | { kind: 'missing' }
  | { kind: 'different'; id: string }
  | { kind: 'same'; id: string }
  /** An older Topo that can't take a sent server. */
  | { kind: 'outdated' }
  | { kind: 'unreachable' }

const DIGESTS_TIMEOUT_MS = 8_000

export function newMcpDigestNonce(): string {
  return createNonSecureContextUuid().replaceAll('-', '')
}

/** Where `name` stands on a host, from that host's digests and the source's own digest. */
export function mcpHostPresenceOf(
  name: string,
  sourceDigest: string,
  digests: readonly McpServerDigest[]
): McpHostPresence {
  const there = digests.find((server) => server.name === name)
  if (!there) {
    return { kind: 'missing' }
  }
  return there.digest === sourceDigest
    ? { kind: 'same', id: there.id }
    : { kind: 'different', id: there.id }
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), DIGESTS_TIMEOUT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** Each host's digests, or why it can't be compared. */
export async function readMcpHostDigests(
  target: RuntimeClientTarget,
  nonce: string
): Promise<McpServerDigest[] | 'outdated' | 'unreachable'> {
  try {
    return await withTimeout(readMcpServerDigests(target, nonce))
  } catch (error) {
    return isMcpMethodMissing(error) ? 'outdated' : 'unreachable'
  }
}

/** The config without its saved values: the other host gets the address or command alone. */
export function withoutSavedValues(config: BotToolInput): BotToolInput {
  return 'url' in config ? { ...config, headers: [] } : { ...config, env: [] }
}

export type McpSendOutcome = {
  received: McpReceivedServer
  sent: McpSendableServer
  keysSent: boolean
}

export async function sendMcpServerToHost(
  source: RuntimeClientTarget,
  sourceId: string,
  destination: RuntimeClientTarget,
  includeKeys: boolean
): Promise<McpSendOutcome> {
  const sendable = await readMcpSendableServer(source, sourceId)
  const sent = includeKeys ? sendable : { ...sendable, config: withoutSavedValues(sendable.config) }
  const received = await receiveMcpServer(destination, sent)
  const rows = 'url' in sent.config ? sent.config.headers : sent.config.env
  return { received, sent, keysSent: rows.length > 0 && !received.keysDropped }
}

/** Removes the server from `destination`, keeping what it was there so Undo can put it back. */
export async function removeMcpServerFromHost(
  destination: RuntimeClientTarget,
  id: string
): Promise<McpSendableServer | null> {
  const kept = await readMcpSendableServer(destination, id).catch(() => null)
  await removeMcpServer(destination, id)
  return kept
}
