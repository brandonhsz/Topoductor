// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClaudeArtifactRecord,
  ClaudeArtifactSnapshot
} from '../../../../../../shared/artifacts/claude-artifacts'
import type {
  NativeChatClaudeArtifact,
  NativeChatTurnClaudeArtifact
} from '../../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { useAppStore } from '@/store'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from '@/store/slices/ui/claude-artifact-panel-slice'
import { NativeChatClaudeArtifactHostContext } from './native-chat-claude-artifact-host'
import { NativeChatClaudeArtifactCard } from './NativeChatClaudeArtifactCard'

// Fixed clock: the views compare times with the present (relative dates, link renewal).
const NOW = Date.UTC(2026, 11, 7, 12)

const rpc = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc.call }))

const URL = 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi'
const ORIGIN = {
  target: { kind: 'environment' as const, environmentId: 'env-1' },
  hostKey: 'tab-1',
  worktreeId: 'wt-1'
}

function artifact(overrides: Partial<NativeChatClaudeArtifact> = {}): NativeChatClaudeArtifact {
  return {
    artifactKey: '5BLZHbn4X7qqgDZVKeZrDi',
    artifactUrl: URL,
    title: 'Libreta de direcciones',
    typeUrl: null,
    renderMode: 'topo-copy',
    kind: 'page',
    latest: { versionId: 'v2', versionNumber: 2 },
    publishCount: 2,
    ...overrides
  }
}

function record(snapshot: ClaudeArtifactSnapshot): ClaudeArtifactRecord {
  return {
    id: '5BLZHbn4X7qqgDZVKeZrDi',
    artifactUrl: URL,
    title: 'Libreta de direcciones',
    typeUrl: null,
    renderMode: 'topo-copy',
    origin: { surface: 'chat', worktreeId: 'wt-1', paneKey: null, agentSessionId: null },
    versions: [
      { versionId: 'v2', versionNumber: 2, publishedAt: '2026-12-07T00:00:00Z', snapshot }
    ],
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z'
  }
}

function renderCard(entries: readonly NativeChatTurnClaudeArtifact[]) {
  return render(
    <NativeChatClaudeArtifactHostContext.Provider value={ORIGIN}>
      <NativeChatClaudeArtifactCard entries={entries} />
    </NativeChatClaudeArtifactHostContext.Provider>
  )
}

function answer(byMethod: Record<string, unknown>): void {
  rpc.call.mockImplementation(async (_target: unknown, method: string) => {
    if (!(method in byMethod)) {
      throw new Error(`unexpected ${method}`)
    }
    const value = byMethod[method]
    if (value instanceof Error) {
      throw value
    }
    return value
  })
}

describe('NativeChatClaudeArtifactCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())
  beforeEach(() => {
    rpc.call.mockReset()
    useAppStore.setState({ claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL })
    vi.stubGlobal('api', { ...window.api, ui: { writeClipboardText: vi.fn(async () => {}) } })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows the title, kind and version, and opens the panel beside the chat', async () => {
    answer({
      'artifacts.claude.get': new Error('no method'),
      'artifacts.claude.view': new Error('x')
    })
    renderCard([{ role: 'card', artifact: artifact() }])
    expect(screen.getByText('Libreta de direcciones')).toBeTruthy()
    expect(screen.getByText('Page')).toBeTruthy()
    expect(screen.getByText('v2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    expect(useAppStore.getState().claudeArtifactPanel).toMatchObject({
      recordId: '5BLZHbn4X7qqgDZVKeZrDi',
      versionId: null,
      origin: ORIGIN
    })
  })

  it('asks the chat host for the record and its view', async () => {
    answer({
      'artifacts.claude.get': { status: 'ok', value: record({ status: 'pending' }) },
      'artifacts.claude.view': {
        status: 'ok',
        value: { mode: 'unavailable', versionId: 'v2', url: URL, reason: 'pending' }
      }
    })
    renderCard([{ role: 'card', artifact: artifact() }])
    expect(await screen.findByText('Copying…')).toBeTruthy()
    expect(rpc.call).toHaveBeenCalledWith(
      ORIGIN.target,
      'artifacts.claude.get',
      { id: '5BLZHbn4X7qqgDZVKeZrDi' },
      expect.anything()
    )
  })

  it('draws a live thumbnail of a copied page', async () => {
    answer({
      'artifacts.claude.get': {
        status: 'ok',
        value: record({ status: 'captured', entryPath: 'index.html', files: [] })
      },
      'artifacts.claude.view': {
        status: 'ok',
        value: {
          mode: 'topo-copy',
          versionId: 'v2',
          contentUrl: 'https://store.example/v/token/index.html',
          expiresAt: new Date(NOW + 15 * 60_000).toISOString()
        }
      }
    })
    const { container } = renderCard([{ role: 'card', artifact: artifact() }])
    await waitFor(() =>
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe(
        'https://store.example/v/token/index.html'
      )
    )
    expect(container.querySelector('iframe')?.getAttribute('tabindex')).toBe('-1')
  })

  it('shows an icon for artifacts only claude.ai can draw, without asking for a view', async () => {
    answer({ 'artifacts.claude.get': { status: 'not-found' } })
    const { container } = renderCard([
      {
        role: 'card',
        artifact: artifact({ renderMode: 'claude-viewer', kind: 'design', typeUrl: 'x' })
      }
    ])
    expect(screen.getByText('Design')).toBeTruthy()
    await waitFor(() => expect(rpc.call).toHaveBeenCalled())
    expect(rpc.call.mock.calls.map(([, method]) => method)).not.toContain('artifacts.claude.view')
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('marks a record with an unseen version as updated', async () => {
    answer({
      'artifacts.claude.get': { status: 'not-found' },
      'artifacts.claude.view': { status: 'not-found' }
    })
    renderCard([{ role: 'card', artifact: artifact() }])
    expect(screen.queryByText('Updated')).toBeNull()
    act(() => {
      useAppStore.getState().applyClaudeArtifactChanges({
        seq: 3,
        changes: [{ seq: 3, recordId: '5BLZHbn4X7qqgDZVKeZrDi', kind: 'version-added' }]
      })
    })
    expect(screen.getByText('Updated')).toBeTruthy()
  })

  it('copies the claude.ai link', async () => {
    answer({
      'artifacts.claude.get': { status: 'not-found' },
      'artifacts.claude.view': { status: 'not-found' }
    })
    renderCard([{ role: 'card', artifact: artifact() }])
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(window.api.ui.writeClipboardText).toHaveBeenCalledWith(URL)
  })

  it('draws a later republish as a line that opens the same artifact', () => {
    answer({ 'artifacts.claude.get': { status: 'not-found' } })
    renderCard([
      { role: 'update', artifact: artifact(), version: { versionId: 'v2', versionNumber: 2 } }
    ])
    expect(screen.getByText(/Updated Libreta de direcciones/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    expect(useAppStore.getState().claudeArtifactPanel.recordId).toBe('5BLZHbn4X7qqgDZVKeZrDi')
  })
})
