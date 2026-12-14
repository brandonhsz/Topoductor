// @vitest-environment happy-dom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatClaudeArtifact } from '../../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { useAppStore } from '@/store'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from '@/store/slices/ui/claude-artifact-panel-slice'
import { NativeChatClaudeArtifactHostContext } from './native-chat-claude-artifact-host'
import { NativeChatClaudeArtifactCard } from './NativeChatClaudeArtifactCard'

const rpc = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc.call }))

const ORIGIN = {
  target: { kind: 'environment' as const, environmentId: 'env-1' },
  hostKey: 'tab-1',
  worktreeId: 'wt-1'
}

function pasted(key: string): NativeChatClaudeArtifact {
  return {
    artifactKey: key,
    artifactUrl: `https://claude.ai/code/artifact/${key}`,
    title: null,
    typeUrl: null,
    renderMode: 'claude-viewer',
    kind: 'artifact',
    latest: { versionId: null, versionNumber: null },
    publishCount: 0,
    pasted: true
  }
}

function renderCards(artifacts: readonly NativeChatClaudeArtifact[]) {
  return render(
    <NativeChatClaudeArtifactHostContext.Provider value={ORIGIN}>
      <NativeChatClaudeArtifactCard
        entries={artifacts.map((artifact) => ({ role: 'card' as const, artifact }))}
      />
    </NativeChatClaudeArtifactHostContext.Provider>
  )
}

function registerCalls(): unknown[][] {
  return rpc.call.mock.calls.filter(([, method]) => method === 'artifacts.claude.registerPasted')
}

describe('NativeChatClaudeArtifactCard for a link the user sent', () => {
  beforeEach(() => {
    rpc.call.mockReset()
    rpc.call.mockImplementation(async (_target: unknown, method: string) => {
      if (method === 'artifacts.claude.get') {
        return { status: 'not-found' }
      }
      return {}
    })
    useAppStore.setState({ claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL })
  })
  afterEach(cleanup)

  it('registers the link with the chat host once, however often it is drawn', async () => {
    const first = renderCards([pasted('PastedOnce000001')])
    first.unmount()
    renderCards([pasted('PastedOnce000001')])
    expect(screen.getByText('Opens with your claude.ai session')).toBeTruthy()
    await waitFor(() => expect(registerCalls()).toHaveLength(1))
    expect(registerCalls()[0]).toEqual([
      ORIGIN.target,
      'artifacts.claude.registerPasted',
      { url: 'https://claude.ai/code/artifact/PastedOnce000001', worktreeId: 'wt-1' },
      expect.anything()
    ])
  })

  it('tries again after a failed registration', async () => {
    rpc.call.mockImplementation(async (_target: unknown, method: string) => {
      if (method === 'artifacts.claude.registerPasted') {
        throw new Error('offline')
      }
      return { status: 'not-found' }
    })
    const first = renderCards([pasted('PastedRetry00001')])
    await waitFor(() => expect(registerCalls()).toHaveLength(1))
    first.unmount()
    renderCards([pasted('PastedRetry00001')])
    await waitFor(() => expect(registerCalls()).toHaveLength(2))
  })

  it('leaves artifacts Claude published to the host that saw the publish', async () => {
    const { artifactKey, artifactUrl } = pasted('PublishedByClaude')
    renderCards([
      {
        artifactKey,
        artifactUrl,
        title: 'Libreta',
        typeUrl: null,
        renderMode: 'topo-copy',
        kind: 'page',
        latest: { versionId: 'v1', versionNumber: 1 },
        publishCount: 1
      }
    ])
    await waitFor(() => expect(rpc.call).toHaveBeenCalled())
    expect(registerCalls()).toHaveLength(0)
  })
})
