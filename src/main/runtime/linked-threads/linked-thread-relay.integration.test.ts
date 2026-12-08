import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import {
  pairedRuntimeConnectionFromOffer,
  pairedRuntimeConnectionToken,
  type PairedRuntimeConnection
} from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { openRemoteRuntimePassthroughSocket } from '../../../shared/remote-runtime/remote-runtime-passthrough-socket'
import { LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY } from '../../../shared/linked-threads/linked-thread-read-only-methods'
import { TopoRuntimeService } from '../topo-runtime'
import { TopoRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import { makeStore } from '../rpc/server/runtime-rpc-worktree-store-fixtures'
import { partialRuntimeStore } from '../construction/test-context/runtime-store-partial-fixture'
import { relayLinkedThreadRead, relayLinkedThreadStream } from './linked-thread-relay'

describe('linked-thread relay: viewer -> relay -> origin server', () => {
  const cleanups: (() => Promise<void> | void)[] = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      await cleanup()
    }
  })

  async function startOrigin(): Promise<PairedRuntimeConnection> {
    const server = new TopoRuntimeRpcServer({
      runtime: new TopoRuntimeService(partialRuntimeStore(makeStore())),
      userDataPath: mkdtempSync(join(tmpdir(), 'topo-linked-thread-')),
      enableWebSocket: true,
      wsPort: 0
    })
    await server.start()
    cleanups.push(() => server.stop())
    const offer = server.createPairingOffer({
      address: '127.0.0.1',
      name: 'relay',
      scope: 'runtime'
    })
    if (!offer.available) {
      throw new Error('pairing unavailable')
    }
    return pairedRuntimeConnectionFromOffer(parsePairingCode(offer.pairingUrl)!)
  }

  async function requestOnce(
    connection: PairedRuntimeConnection,
    capabilities: readonly string[],
    method: string
  ): Promise<{ ok: boolean; error?: { code: string; message: string } }> {
    let answer: (frame: { ok: boolean; error?: { code: string; message: string } }) => void
    const answered = new Promise<{ ok: boolean; error?: { code: string; message: string } }>(
      (resolve) => {
        answer = resolve
      }
    )
    const socket = await openRemoteRuntimePassthroughSocket(
      connection,
      capabilities,
      {
        onText: (plaintext) => answer(JSON.parse(plaintext)),
        onBinary: () => {},
        onClose: () => {}
      },
      { timeoutMs: 5_000 }
    )
    cleanups.push(() => socket.close())
    socket.send(
      JSON.stringify({
        id: 'req-1',
        deviceToken: pairedRuntimeConnectionToken(connection),
        method,
        params: { sessionId: 'session-1', message: 'hi' }
      })
    )
    return answered
  }

  it('pins a socket read-only when it declares the viewer capability', async () => {
    const connection = await startOrigin()
    const readOnly = await requestOnce(
      connection,
      [LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY],
      'agentSession.send'
    )
    expect(readOnly.ok).toBe(false)
    expect(readOnly.error?.code).toBe('forbidden')
    expect(readOnly.error?.message).toContain('read-only')

    const interactive = await requestOnce(connection, [], 'agentSession.send')
    expect(interactive.error?.message ?? '').not.toContain('read-only')
  })

  it('forwards a read and keeps the origin refusal code', async () => {
    const connection = await startOrigin()
    const read = relayLinkedThreadRead({
      origin: { environmentId: 'env-b', name: 'Server B', connection },
      method: 'linkedThread.terminalChat',
      params: { terminalHandle: 'term_missing' },
      clientCapabilities: []
    })
    const refusal = await read.then(
      () => null,
      (error: { code: string; message: string }) => error
    )
    // The origin admitted the read and answered with its own refusal: its graph is not ready.
    expect(refusal?.code).toBe('runtime_unavailable')
  })

  it('refuses writes before dialling the origin', async () => {
    const unreachable = pairedRuntimeConnectionFromOffer({
      endpoint: 'ws://127.0.0.1:1',
      deviceToken: 'token',
      publicKeyB64: 'key'
    })
    const origin = { environmentId: 'env-b', name: 'Server B', connection: unreachable }
    await expect(
      relayLinkedThreadRead({
        origin,
        method: 'agentSession.send',
        params: {},
        clientCapabilities: []
      })
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      relayLinkedThreadStream({
        origin,
        method: 'terminal.multiplex',
        params: {},
        clientCapabilities: [],
        emit: () => {}
      })
    ).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('ends a relayed stream when the viewer leaves', async () => {
    const connection = await startOrigin()
    const left = new AbortController()
    const frames: unknown[] = []
    const stream = relayLinkedThreadStream({
      origin: { environmentId: 'env-b', name: 'Server B', connection },
      method: 'agentSession.subscribeStatus',
      params: {},
      clientCapabilities: [],
      signal: left.signal,
      emit: (frame) => frames.push(frame)
    })
    left.abort()
    await expect(stream).resolves.toBeUndefined()
  })
})
