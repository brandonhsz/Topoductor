// @vitest-environment happy-dom

import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClaudeArtifactChange,
  ClaudeArtifactRecord,
  ClaudeArtifactSurface
} from '../../../../shared/artifacts/claude-artifacts'
import { useAppStore } from '@/store'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from '@/store/slices/ui/claude-artifact-panel-slice'
import { publishClaudeArtifactChanges } from './claude-artifact-changes'
import { ClaudeArtifactTerminalNotices } from './ClaudeArtifactTerminalNotices'

type ToastCall = (
  message: string,
  options: { action: { label: string; onClick: () => void }; id: string }
) => void

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), toast: vi.fn<ToastCall>() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))
vi.mock('sonner', () => ({ toast: mocks.toast }))

const HOST = { kind: 'environment' as const, environmentId: 'env-1' }

function record(
  id: string,
  surface: ClaudeArtifactSurface,
  title: string | null
): ClaudeArtifactRecord {
  return {
    id,
    artifactUrl: `https://claude.ai/artifact/${id}`,
    title,
    typeUrl: null,
    renderMode: 'topo-copy',
    origin: { surface, worktreeId: 'wt-1', paneKey: null, agentSessionId: null },
    versions: [],
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z'
  }
}

function serve(records: readonly ClaudeArtifactRecord[]): void {
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { id: string }) => {
    const found = records.find((candidate) => candidate.id === params.id)
    if (method !== 'artifacts.claude.get') {
      throw new Error(method)
    }
    return found ? { status: 'ok', value: found } : { status: 'not-found' }
  })
}

function changes(...list: [string, ClaudeArtifactChange['kind']][]): void {
  act(() => {
    publishClaudeArtifactChanges(
      {
        seq: list.length,
        changes: list.map(([recordId, kind], index) => ({ seq: index + 1, recordId, kind }))
      },
      HOST
    )
  })
}

describe('ClaudeArtifactTerminalNotices', () => {
  beforeEach(() => {
    mocks.rpc.mockReset()
    mocks.toast.mockReset()
    useAppStore.setState({ claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL })
  })
  afterEach(cleanup)

  it('tells about a terminal publish once, with a View action that opens it over the app', async () => {
    serve([record('TerminalPage0001', 'terminal', 'Libreta')])
    render(<ClaudeArtifactTerminalNotices />)
    changes(['TerminalPage0001', 'created'], ['TerminalPage0001', 'version-added'])

    await waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    const [message, options] = mocks.toast.mock.calls[0]
    expect(message).toBe('Claude published “Libreta”')
    expect(options.action.label).toBe('View')
    expect(mocks.rpc).toHaveBeenCalledOnce()
    options.action.onClick()
    expect(useAppStore.getState().claudeArtifactPanel).toMatchObject({
      recordId: 'TerminalPage0001',
      versionId: null,
      origin: { target: HOST, hostKey: null, worktreeId: 'wt-1' }
    })
  })

  it('says nothing for chat or pasted artifacts, snapshot updates and deletions', async () => {
    serve([
      record('ChatPublish00001', 'chat', 'Chat'),
      record('PastedLink000001', 'pasted', 'Pasted'),
      record('TerminalPage0002', 'terminal', 'Terminal')
    ])
    render(<ClaudeArtifactTerminalNotices />)
    changes(
      ['ChatPublish00001', 'created'],
      ['PastedLink000001', 'created'],
      ['TerminalPage0002', 'snapshot-updated'],
      ['TerminalPage0002', 'deleted']
    )
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2))
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('names an untitled publish', async () => {
    serve([record('TerminalPage0003', 'terminal', null)])
    render(<ClaudeArtifactTerminalNotices />)
    changes(['TerminalPage0003', 'version-added'])
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.toast.mock.calls[0]?.[0]).toBe('Claude published “Untitled artifact”')
  })
})
