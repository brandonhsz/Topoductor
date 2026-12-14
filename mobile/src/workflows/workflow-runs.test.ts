import { describe, expect, it } from 'vitest'
import type { Translate } from '../i18n/mobile-i18n'
import { workflowRunRead, workflowRunsListRead } from './workflow-run-operations'
import { workflowStatusLabel, workspaceName } from './workflow-run-presentation'

const rpcReply = (result: unknown) => ({ id: 'rpc-1', ok: true as const, result })
const identity: Translate = (_key, fallback) => fallback

describe('phone Workflows runs', () => {
  it('reads a run list, keeping a status this app does not know as running', () => {
    const runs = workflowRunsListRead.interpret(
      rpcReply([
        {
          id: 'run-1',
          flowId: 'flow-1',
          flowName: 'Ticket',
          worktreeId: 'repo::/work/ticket',
          status: 'paused-by-future-topo',
          pendingCount: 0,
          createdAt: 1,
          updatedAt: 2,
          mode: 'orchestrated'
        }
      ])
    )
    expect(runs).toHaveLength(1)
    expect(runs[0]?.status).toBe('running')
  })

  it('reads a run’s pending decision with its choices', () => {
    const run = workflowRunRead.interpret(
      rpcReply({
        id: 'run-1',
        flowName: 'Ticket',
        worktreeId: 'repo::/work/ticket',
        status: 'waiting',
        steps: [],
        pending: [{ id: 'd-1', title: 'Review', prompt: 'Ship?', choices: ['Yes', 'No'] }],
        error: null
      })
    )
    expect(run.pending[0]?.choices).toEqual(['Yes', 'No'])
    expect(run.pending[0]?.fields).toEqual([])
  })

  it('names a workspace by its folder, on any platform', () => {
    expect(workspaceName('repo::/work/ticket')).toBe('ticket')
    expect(workspaceName('repo::C:\\work\\ticket\\')).toBe('ticket')
    expect(workspaceName('plain')).toBe('plain')
  })

  it('calls a run with pending decisions «Your turn» whatever its status', () => {
    expect(workflowStatusLabel('running', 1, identity)).toBe('Your turn')
    expect(workflowStatusLabel('completed', 0, identity)).toBe('Done')
  })
})
