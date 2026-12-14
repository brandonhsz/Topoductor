// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from '@/store/slices/ui/claude-artifact-panel-slice'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  NativeChatClaudeArtifactSplit,
  claudeArtifactPanelLayoutFor,
  clampClaudeArtifactPanelWidth
} from './NativeChatClaudeArtifactSplit'
import { useNativeChatClaudeArtifactHost } from './native-chat-claude-artifact-host'

const rpc = vi.hoisted(() => ({ call: vi.fn(async () => ({ status: 'not-found' })) }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc.call }))
vi.mock('../../pane/ownership/use-native-chat-tab-owner', () => ({
  useNativeChatTabOwnerWorktreeId: () => 'wt-1'
}))

let observedWidth = 1200
class FixedResizeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element): void {
    const size: ResizeObserverSize = { blockSize: 0, inlineSize: observedWidth }
    const entry: ResizeObserverEntry = {
      target,
      contentRect: new DOMRect(0, 0, observedWidth, 0),
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size]
    }
    this.callback([entry], this)
  }
  disconnect(): void {}
  unobserve(): void {}
}

function HostProbe(): React.JSX.Element {
  const host = useNativeChatClaudeArtifactHost()
  return <div data-testid="probe">{`${host.hostKey}:${host.worktreeId}`}</div>
}

function renderSplit(): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <NativeChatClaudeArtifactSplit target={{ kind: 'local' }} hostKey="tab-1">
        <HostProbe />
      </NativeChatClaudeArtifactSplit>
    </TooltipProvider>
  )
}

function open(hostKey: string): void {
  act(() =>
    useAppStore.getState().openClaudeArtifactPanel('rec-1', null, {
      target: { kind: 'local' },
      hostKey,
      worktreeId: 'wt-1',
      artifact: {
        artifactUrl: 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi',
        title: 'Libreta',
        kind: 'page',
        renderMode: 'topo-copy'
      }
    })
  )
}

describe('claudeArtifactPanelLayoutFor', () => {
  it('sits beside a wide chat and covers a narrow one', () => {
    expect(claudeArtifactPanelLayoutFor(1200)).toBe('side')
    expect(claudeArtifactPanelLayoutFor(719)).toBe('full')
  })

  it('keeps room for the chat beside the panel', () => {
    expect(clampClaudeArtifactPanelWidth(2000, 1000)).toBe(640)
    expect(clampClaudeArtifactPanelWidth(100, 1000)).toBe(360)
  })
})

describe('NativeChatClaudeArtifactSplit', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FixedResizeObserver)
    useAppStore.setState({ claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('tells its cards which chat and workspace they sit in', () => {
    renderSplit()
    expect(screen.getByTestId('probe').textContent).toBe('tab-1:wt-1')
  })

  it('draws the panel beside its own chat only', () => {
    observedWidth = 1200
    const { container } = renderSplit()
    open('tab-2')
    expect(container.querySelector('[data-claude-artifact-panel]')).toBeNull()
    open('tab-1')
    expect(container.querySelector('[data-claude-artifact-panel="side"]')).not.toBeNull()
    expect(screen.getByRole('separator')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close artifact' }))
    expect(useAppStore.getState().claudeArtifactPanel.recordId).toBeNull()
  })

  it('covers a narrow chat, keeping it mounted behind, with a way back', () => {
    observedWidth = 400
    const { container } = renderSplit()
    open('tab-1')
    expect(container.querySelector('[data-claude-artifact-panel="full"]')).not.toBeNull()
    expect(screen.getByTestId('probe')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
    expect(container.querySelector('[data-claude-artifact-panel]')).toBeNull()
  })
})
