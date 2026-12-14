import { useEffect, useRef, useState } from 'react'
import { loadHosts } from '../../host-catalog/host-store'
import { directPairingInstallationIds } from '../../host-descriptors/direct-pairing-installations'
import { requestServerOwnPairing } from '../../host-screen/workspace-actions/server-own-pairing'
import type { Translate } from '../../i18n/mobile-i18n'
import { useRpcClientContext } from '../../transport/connection/client-context'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { readDesktopRelayedServers } from '../../worktree/execution-hosts/desktop-relayed-servers'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { parsePairingCode } from '../pairing'
import {
  startPreProfilePairing,
  type PreProfilePairingAttempt
} from '../pre-profile-pairing-coordinator'
import { bringDesktopServers, type BringServerResult } from './bring-desktop-servers'
import { loadOfferedServers, rememberOfferedServers } from './bring-servers-offered-store'
import { holdConnectedHostClient, type HeldHostClient } from './connected-host-client-hold'
import {
  selectDesktopServersToBring,
  serverToBringKey,
  type ServerToBring
} from './desktop-servers-to-bring'

// The success beat already holds the screen; a desktop slower than this skips the offer.
const CONNECT_TIMEOUT_MS = 4_000
const READ_TIMEOUT_MS = 3_000
// pair-confirm's own bound for one pairing.
const SERVER_PAIRING_TIMEOUT_MS = 25_000

export type PairBringServersState =
  | { phase: 'idle' }
  | { phase: 'offer'; desktopName: string; servers: readonly ServerToBring[] }
  | { phase: 'pairing'; desktopName: string; servers: readonly ServerToBring[]; at: number }
  | { phase: 'done'; desktopName: string; results: readonly BringServerResult[] }

type Held = { desktopName: string; client: RpcClient; servers: readonly ServerToBring[] }

function withinMs<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ])
}

async function desktopName(hostId: string): Promise<string | null> {
  const host = (await loadHosts().catch(() => [])).find((entry) => entry.id === hostId)
  return host ? (host.personalName ?? host.name) : null
}

/** After pairing a desktop: offer its relayed servers once, then pair them all on one yes. */
export function usePairBringServers(t: Translate) {
  const context = useRpcClientContext()
  const [state, setState] = useState<PairBringServersState>({ phase: 'idle' })
  const heldRef = useRef<HeldHostClient | null>(null)
  const offerRef = useRef<Held | null>(null)
  const attemptRef = useRef<PreProfilePairingAttempt | null>(null)
  const disposedRef = useRef(false)

  const release = (): void => {
    heldRef.current?.release()
    heldRef.current = null
  }
  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      attemptRef.current?.dispose()
      attemptRef.current = null
      heldRef.current?.release()
      heldRef.current = null
    }
  }, [])

  /** Whether the desktop has servers to offer; the offer then shows until the user answers it. */
  const offerFor = async (hostId: string): Promise<boolean> => {
    release()
    const held = holdConnectedHostClient(context, hostId, CONNECT_TIMEOUT_MS)
    heldRef.current = held
    const client = await held.client
    const [hosts, offered, name] = client
      ? await Promise.all([
          withinMs(readDesktopRelayedServers(client), READ_TIMEOUT_MS, null),
          loadOfferedServers(hostId),
          desktopName(hostId)
        ])
      : [[], new Set<string>(), null]
    const servers = selectDesktopServersToBring(hosts ?? [], {
      direct: new Set(directPairingInstallationIds(null)),
      offered
    })
    if (!client || servers.length === 0 || disposedRef.current || heldRef.current !== held) {
      if (heldRef.current === held) {
        release()
      }
      return false
    }
    // Asked once: declining, or a server that stays relayed, is never offered again for this desktop.
    void rememberOfferedServers(hostId, servers.map(serverToBringKey))
    const shownName = name ?? t('pairing.bringServers.yourComputer', 'Your computer')
    offerRef.current = { desktopName: shownName, client, servers }
    setState({ phase: 'offer', desktopName: shownName, servers })
    return true
  }

  const pairWithCode = async (code: string): Promise<{ hostId: string }> => {
    const offer = parsePairingCode(code)
    if (!offer) {
      throw new Error('The server answered with an invalid pairing code.')
    }
    const attempt = startPreProfilePairing({ offer, timeoutMs: SERVER_PAIRING_TIMEOUT_MS })
    attemptRef.current = attempt
    try {
      const paired = await attempt.result
      // Same as pair-confirm: drop a cached client so it loads the endpoint just saved.
      context.refreshHostClient(paired.hostId)
      return paired
    } finally {
      attempt.dispose()
      if (attemptRef.current === attempt) {
        attemptRef.current = null
      }
    }
  }

  const accept = async (): Promise<void> => {
    const held = offerRef.current
    // Taken once, so a second tap before the redraw never starts a second batch.
    offerRef.current = null
    if (!held) {
      return
    }
    const { client, servers } = held
    const name = held.desktopName
    setState({ phase: 'pairing', desktopName: name, servers, at: 0 })
    const results = await bringDesktopServers(
      servers,
      {
        requestPairing: (server) =>
          requestServerOwnPairing({
            serverClient: scopeRpcClientToExecutionHost(client, server.hostId),
            serverName: server.label,
            desktopName: name,
            t
          }),
        pair: pairWithCode
      },
      {
        isCancelled: () => disposedRef.current,
        onStart: (_server, at) => setState({ phase: 'pairing', desktopName: name, servers, at })
      }
    )
    if (disposedRef.current) {
      return
    }
    release()
    setState({ phase: 'done', desktopName: name, results })
  }

  return { state, offerFor, accept }
}
