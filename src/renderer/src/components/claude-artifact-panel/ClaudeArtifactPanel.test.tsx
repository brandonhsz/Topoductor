// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLAUDE_AI_SESSION_PARTITION,
  type ClaudeArtifactRecord,
  type ClaudeArtifactView
} from '../../../../shared/artifacts/claude-artifacts'
import type { ClaudeArtifactPanelOrigin } from '@/store/slices/ui/claude-artifact-panel-slice'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ClaudeArtifactPanel } from './ClaudeArtifactPanel'

// Fixed clock: the views compare times with the present (relative dates, link renewal).
const NOW = Date.UTC(2026, 11, 7, 12)

const rpc = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc.call }))
const links = vi.hoisted(() => ({ openRoutedHttpLink: vi.fn() }))
vi.mock('@/lib/browser/navigation/http-link-destinations', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openRoutedHttpLink: links.openRoutedHttpLink
}))

const URL = 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR'
const ORIGIN: ClaudeArtifactPanelOrigin = {
  target: { kind: 'local' },
  hostKey: 'tab-1',
  worktreeId: 'wt-1',
  artifact: {
    artifactUrl: URL,
    title: 'Hidden worktrees',
    kind: 'design',
    renderMode: 'claude-viewer'
  }
}

function record(versionIds: string[]): ClaudeArtifactRecord {
  return {
    id: 'FPwQRzviTAZHuQHWBJ7tvR',
    artifactUrl: URL,
    title: 'Hidden worktrees',
    typeUrl: null,
    renderMode: 'topo-copy',
    origin: { surface: 'chat', worktreeId: 'wt-1', paneKey: null, agentSessionId: null },
    versions: versionIds.map((versionId, index) => ({
      versionId,
      versionNumber: versionIds.length - index,
      publishedAt: '2026-12-07T10:00:00Z',
      snapshot: { status: 'captured', entryPath: 'index.html', files: [] }
    })),
    createdAt: '2026-12-07T10:00:00Z',
    updatedAt: '2026-12-07T10:00:00Z'
  }
}

function answer(view: ClaudeArtifactView | 'not-found', versions: string[] = ['v1']): void {
  rpc.call.mockImplementation(async (_target: unknown, method: string) => {
    if (method === 'artifacts.claude.get') {
      return view === 'not-found'
        ? { status: 'not-found' }
        : { status: 'ok', value: record(versions) }
    }
    if (method === 'artifacts.claude.view') {
      return view === 'not-found' ? { status: 'not-found' } : { status: 'ok', value: view }
    }
    throw new Error(method)
  })
}

function renderPanel(
  props: Partial<React.ComponentProps<typeof ClaudeArtifactPanel>> = {}
): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <ClaudeArtifactPanel
        recordId="FPwQRzviTAZHuQHWBJ7tvR"
        versionId={null}
        origin={ORIGIN}
        layout="side"
        onClose={() => {}}
        {...props}
      />
    </TooltipProvider>
  )
}

const VIEWER: ClaudeArtifactView = {
  mode: 'claude-viewer',
  versionId: null,
  url: URL,
  partition: CLAUDE_AI_SESSION_PARTITION
}

describe('ClaudeArtifactPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())
  beforeEach(() => {
    rpc.call.mockReset()
    links.openRoutedHttpLink.mockReset()
    Reflect.deleteProperty(window, '__TOPO_WEB_CLIENT__')
  })
  afterEach(cleanup)

  it('draws a copied page from its signed URL', async () => {
    answer({
      mode: 'topo-copy',
      versionId: 'v1',
      contentUrl: 'https://store.example/v/t1/index.html',
      expiresAt: new Date(NOW + 900_000).toISOString()
    })
    const { container } = renderPanel()
    await waitFor(() =>
      expect(container.querySelector('iframe')?.getAttribute('src')).toBe(
        'https://store.example/v/t1/index.html'
      )
    )
    expect(screen.getByText('Hidden worktrees')).toBeTruthy()
    expect(rpc.call).toHaveBeenCalledWith(
      ORIGIN.target,
      'artifacts.claude.view',
      { id: 'FPwQRzviTAZHuQHWBJ7tvR' },
      expect.anything()
    )
  })

  it('asks for the version the reader picked', async () => {
    answer(
      {
        mode: 'topo-copy',
        versionId: 'v1',
        contentUrl: 'https://store.example/v/t1/index.html',
        expiresAt: new Date(NOW + 900_000).toISOString()
      },
      ['v2', 'v1']
    )
    renderPanel({ versionId: 'v1' })
    await screen.findByRole('combobox')
    expect(rpc.call).toHaveBeenCalledWith(
      ORIGIN.target,
      'artifacts.claude.view',
      { id: 'FPwQRzviTAZHuQHWBJ7tvR', versionId: 'v1' },
      expect.anything()
    )
  })

  it('explains a copy still on its way and offers claude.ai', async () => {
    answer({ mode: 'unavailable', versionId: 'v1', url: URL, reason: 'pending' })
    renderPanel()
    expect(await screen.findByText('Topo is still copying this version.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'View with claude.ai' })).toBeTruthy()
  })

  it('embeds claude.ai with the shared session partition on desktop', async () => {
    answer(VIEWER)
    const { container } = renderPanel()
    await waitFor(() => expect(container.querySelector('webview')).not.toBeNull())
    const webview = container.querySelector('webview')!
    expect(webview.getAttribute('partition')).toBe(CLAUDE_AI_SESSION_PARTITION)
    expect(webview.getAttribute('src')).toBe(URL)
  })

  it('asks for a claude.ai session when the page lands on its login, then signs in there', async () => {
    answer(VIEWER)
    const { container } = renderPanel()
    await waitFor(() => expect(container.querySelector('webview')).not.toBeNull())
    const webview = container.querySelector('webview')!
    act(() => {
      webview.dispatchEvent(
        Object.assign(new Event('did-navigate'), {
          url: 'https://claude.ai/login?returnTo=%2Fartifact'
        })
      )
    })
    expect(screen.getByText('Sign in to claude.ai to view this design')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to claude.ai' }))
    expect(screen.queryByText('Sign in to claude.ai to view this design')).toBeNull()
    expect(webview.getAttribute('src')).toMatch(/^https:\/\/claude\.ai\/login/)
    act(() => {
      webview.dispatchEvent(
        Object.assign(new Event('did-navigate'), { url: 'https://claude.ai/new' })
      )
    })
    expect(webview.getAttribute('src')).toBe(URL)
  })

  it('falls back to what the chat knew when the host has no record', async () => {
    answer('not-found')
    const { container } = renderPanel()
    await waitFor(() => expect(container.querySelector('webview')?.getAttribute('src')).toBe(URL))
  })

  it('offers a browser on clients without a webview', async () => {
    Reflect.set(window, '__TOPO_WEB_CLIENT__', true)
    answer(VIEWER)
    const { container } = renderPanel({ layout: 'full' })
    const [open] = await screen.findAllByRole('button', { name: /System Browser|Topo Browser/ })
    expect(container.querySelector('webview')).toBeNull()
    fireEvent.click(open!)
    expect(links.openRoutedHttpLink).toHaveBeenCalledWith(
      URL,
      expect.objectContaining({ worktreeId: 'wt-1' })
    )
  })

  it('goes back to the chat from the full-screen layout', async () => {
    answer('not-found')
    const onClose = vi.fn()
    renderPanel({ layout: 'full', onClose })
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes from the side layout', async () => {
    answer('not-found')
    const onClose = vi.fn()
    renderPanel({ onClose })
    fireEvent.click(screen.getByRole('button', { name: 'Close artifact' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
