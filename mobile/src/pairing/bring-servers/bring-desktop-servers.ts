// Pairs the phone with each server a desktop relays, one after another, after the user's single yes.
import type { ServerOwnPairing } from '../../host-screen/workspace-actions/server-own-pairing'
import type { ServerToBring } from './desktop-servers-to-bring'

export type BringServerResult =
  | { server: ServerToBring; kind: 'paired'; hostId: string }
  | { server: ServerToBring; kind: 'relayed'; reason: string | null }

export type BringServersDependencies = {
  /** The server's own pairing code, minted for this phone through the desktop. */
  requestPairing: (server: ServerToBring) => Promise<ServerOwnPairing>
  /** The same verified pairing pair-confirm runs (pinned key, expiry); rejects when it fails. */
  pair: (code: string) => Promise<{ hostId: string }>
}

/**
 * Sequential so pairing journals and the server's Relay never race; a server that refuses or fails
 * stays reachable through the desktop, so its outcome is `relayed`, never an error.
 */
export async function bringDesktopServers(
  servers: readonly ServerToBring[],
  dependencies: BringServersDependencies,
  hooks: { onStart?: (server: ServerToBring, index: number) => void; isCancelled: () => boolean }
): Promise<BringServerResult[]> {
  const results: BringServerResult[] = []
  for (const [index, server] of servers.entries()) {
    if (hooks.isCancelled()) {
      break
    }
    hooks.onStart?.(server, index)
    results.push(await bringOne(server, dependencies))
  }
  return results
}

async function bringOne(
  server: ServerToBring,
  dependencies: BringServersDependencies
): Promise<BringServerResult> {
  let answer: ServerOwnPairing
  try {
    answer = await dependencies.requestPairing(server)
  } catch {
    return { server, kind: 'relayed', reason: null }
  }
  if (answer.kind === 'refused') {
    return { server, kind: 'relayed', reason: answer.message }
  }
  try {
    const { hostId } = await dependencies.pair(answer.code)
    return { server, kind: 'paired', hostId }
  } catch (error) {
    console.warn('[bring-desktop-servers] pairing with a relayed server failed', error)
    return { server, kind: 'relayed', reason: null }
  }
}
