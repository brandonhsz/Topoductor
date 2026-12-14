import { describe, expect, it, vi } from 'vitest'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import {
  PairingApprovalPendingError,
  PairingApprovalRefusedError,
  racePairingCandidates
} from './pairing-candidate-race'
import {
  awaitPairingApproval,
  pairingApprovalCodeOf,
  raceAwaitingApproval
} from './pairing-approval-wait'

function approvalReply(code: string): RpcResponse {
  return {
    id: '1',
    ok: false,
    error: {
      code,
      message: 'approval',
      data: { approvalCode: 'K7QM-2XFD', expiresAt: 1 }
    },
    _meta: { runtimeId: 'r' }
  }
}

const answered: RpcResponse = {
  id: '1',
  ok: true,
  result: { runtimeId: 'r' },
  _meta: { runtimeId: 'r' }
}

function client(...replies: RpcResponse[]): PairingCandidateClient {
  const queue = [...replies]
  return {
    sendRequest: vi.fn(async () => queue.shift() ?? replies.at(-1)!),
    close: vi.fn()
  }
}

describe('pairing while the desktop requires approval', () => {
  it('reports the held path with its code instead of a pairing failure', async () => {
    const held = client(approvalReply('device_approval_pending'))
    const error = await racePairingCandidates([{ path: 'direct', client: held }]).catch(
      (caught: unknown) => caught
    )
    if (!(error instanceof PairingApprovalPendingError)) {
      throw new Error('expected the held path to be reported')
    }
    expect(error.approval.approvalCode).toBe('K7QM-2XFD')
    expect(held.close).not.toHaveBeenCalled()
  })

  it('continues on the held path once the desktop approves', async () => {
    const held = client(approvalReply('device_approval_pending'), answered)
    const pending = new PairingApprovalPendingError(
      { path: 'direct', client: held },
      { state: 'pending', approvalCode: 'K7QM-2XFD', expiresAt: 1 }
    )
    const onAwaitingApproval = vi.fn()
    const winner = await awaitPairingApproval({
      pending,
      isDisposed: () => false,
      onAwaitingApproval,
      sleep: () => Promise.resolve()
    })
    expect(winner.client).toBe(held)
    expect(onAwaitingApproval).toHaveBeenCalledWith(pending.approval)
  })

  it('shows the code only while the desktop holds the phone', async () => {
    const held = client(approvalReply('device_approval_pending'), answered)
    const logs: { message: string; detail?: string }[] = []
    const log = (_level: string, message: string, detail?: string) => {
      logs.push({ message, detail })
      if (message.startsWith('Waiting')) {
        expect(pairingApprovalCodeOf(logs)).toBe('K7QM-2XFD')
      }
    }
    await raceAwaitingApproval([{ path: 'direct', client: held }], {
      isDisposed: () => false,
      onAwaitingApproval: vi.fn(),
      log,
      pollMs: 0
    })
    expect(logs.map((entry) => entry.message)).toContain('Waiting for approval on the desktop')
    expect(pairingApprovalCodeOf(logs)).toBeNull()
  })

  it('stops with the verdict when the desktop denies the phone', async () => {
    const held = client(approvalReply('device_approval_denied'))
    await expect(
      awaitPairingApproval({
        pending: new PairingApprovalPendingError(
          { path: 'direct', client: held },
          { state: 'pending', approvalCode: 'K7QM-2XFD', expiresAt: 1 }
        ),
        isDisposed: () => false,
        onAwaitingApproval: vi.fn(),
        sleep: () => Promise.resolve()
      })
    ).rejects.toBeInstanceOf(PairingApprovalRefusedError)
  })
})
