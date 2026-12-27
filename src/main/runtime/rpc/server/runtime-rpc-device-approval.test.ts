import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { TopoRuntimeService } from '../../topo-runtime'
import { TopoRuntimeRpcServer } from './runtime-rpc'
import { DEVICE_APPROVAL_TTL_MS } from '../../../../shared/remote-runtime/pairing/device-approval-contract'
import '../../../../shared/remote-runtime/e2ee/node/e2ee-crypto'
import {
  authenticateMobileWsSession,
  createEncryptedWsResponseReader,
  sendEncryptedWsRequest,
  type AuthenticatedMobileWs
} from './runtime-rpc-mobile-ws-test-harness'

async function startServer(requireApproval: boolean | null): Promise<TopoRuntimeRpcServer> {
  const server = new TopoRuntimeRpcServer({
    runtime: new TopoRuntimeService(),
    userDataPath: mkdtempSync(join(tmpdir(), 'topo-device-approval-rpc-')),
    enableWebSocket: true,
    wsPort: 0
  })
  if (requireApproval !== null) {
    server.deviceApprovals.setPolicy({ requireApproval })
  }
  await server.start()
  return server
}

async function pairClient(
  server: TopoRuntimeRpcServer,
  scope: 'mobile' | 'runtime'
): Promise<AuthenticatedMobileWs> {
  const offer = server.createPairingOffer({ address: '127.0.0.1', name: 'Client', scope })
  if (!offer.available) {
    throw new Error('WebSocket pairing unavailable')
  }
  return authenticateMobileWsSession(offer.pairingUrl)
}

const RefusalSchema = z.object({
  error: z.object({ data: z.object({ approvalCode: z.string() }) })
})

function approvalCodeOf(response: Record<string, unknown>): string {
  return RefusalSchema.parse(response).error.data.approvalCode
}

let requestSeq = 0
async function call(
  session: AuthenticatedMobileWs,
  method: string,
  params?: unknown
): Promise<Record<string, unknown>> {
  const reader = createEncryptedWsResponseReader(session)
  try {
    const id = `req-${++requestSeq}`
    sendEncryptedWsRequest(session, { id, method, ...(params ? { params } : {}) })
    return await reader.next(id)
  } finally {
    reader.dispose()
  }
}

describe('host approval for newly paired devices', () => {
  const servers: TopoRuntimeRpcServer[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(servers.splice(0).map((server) => server.stop()))
  })

  it('serves a new device right away when approval is off by default', async () => {
    const server = await startServer(null)
    servers.push(server)
    const session = await pairClient(server, 'runtime')
    try {
      await expect(call(session, 'status.get')).resolves.toMatchObject({ ok: true })
      expect(server.deviceApprovals.list()).toEqual([])
    } finally {
      session.ws.close()
    }
  })

  it.each(['runtime', 'mobile'] as const)(
    'refuses every request from an unapproved %s device until approved',
    async (scope) => {
      const server = await startServer(true)
      servers.push(server)
      const session = await pairClient(server, scope)
      try {
        const refused = await call(session, 'status.get')
        expect(refused).toMatchObject({
          ok: false,
          error: { code: 'device_approval_pending' }
        })
        const approvalCode = approvalCodeOf(refused)
        // Not just status: any method, including credential self-service, is refused.
        await expect(
          call(session, 'pairing.exchangeTicket', { deviceToken: 'a'.repeat(48) })
        ).resolves.toMatchObject({ ok: false, error: { code: 'device_approval_pending' } })
        expect(server.deviceApprovals.list()).toEqual([
          expect.objectContaining({ approvalCode, scope })
        ])

        server.deviceApprovals.decide(approvalCode, 'approve')

        // The same connection continues once approved.
        await expect(call(session, 'status.get')).resolves.toMatchObject({ ok: true })
        expect(server.deviceApprovals.list()).toEqual([])
      } finally {
        session.ws.close()
      }
    }
  )

  it('keeps a denied device out', async () => {
    const server = await startServer(true)
    servers.push(server)
    const session = await pairClient(server, 'runtime')
    try {
      const refused = await call(session, 'status.get')
      const approvalCode = approvalCodeOf(refused)
      server.deviceApprovals.decide(approvalCode, 'deny')
      await expect(call(session, 'status.get')).resolves.toMatchObject({
        ok: false,
        error: { code: 'device_approval_denied' }
      })
      expect(() => server.deviceApprovals.decide(approvalCode, 'approve')).toThrow(
        'approval_denied'
      )
    } finally {
      session.ws.close()
    }
  })

  it('expires a request nobody approved within ten minutes', async () => {
    const server = await startServer(true)
    servers.push(server)
    const session = await pairClient(server, 'runtime')
    try {
      const refused = await call(session, 'status.get')
      const approvalCode = approvalCodeOf(refused)
      const later = Date.now() + DEVICE_APPROVAL_TTL_MS + 1
      vi.spyOn(Date, 'now').mockReturnValue(later)
      await expect(call(session, 'status.get')).resolves.toMatchObject({
        ok: false,
        error: { code: 'device_approval_expired' }
      })
      expect(server.deviceApprovals.list()).toEqual([])
      expect(() => server.deviceApprovals.decide(approvalCode, 'approve')).toThrow(
        'approval_expired'
      )
    } finally {
      session.ws.close()
    }
  })
})
