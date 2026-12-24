// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import type {
  ClaudeArtifactRecord,
  ClaudeArtifactSnapshot
} from '../../../../shared/artifacts/claude-artifacts'

vi.mock('./ArtifactPreview', () => ({
  ArtifactPreview: () => null
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from '@/store/slices/ui/claude-artifact-panel-slice'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTerminalTab } from '../activity/threads/activity-thread-projection.test-fixture'
import { ArtifactCollection } from './ArtifactCollection'
import type { ClaudeArtifactCatalogEntry } from './claude-artifact-catalog'

// Fixed clock: the views compare times with the present (relative dates, link renewal).
const NOW = Date.UTC(2026, 11, 7, 12)

const DAY_MS = 24 * 60 * 60 * 1000
const HOST = { kind: 'environment' as const, environmentId: 'env-1' }
const PANE_KEY = 'tab-claude:11111111-1111-4111-8111-111111111111'

function topoArtifact(slug: string, title: string, daysAgo: number): ArtifactListItem {
  const at = new Date(NOW - daysAgo * DAY_MS).toISOString()
  return {
    artifact: {
      version: 1,
      slug,
      title,
      originalFileName: `${slug}.html`,
      sourceContentType: 'text/html',
      renderedContentType: 'text/html',
      createdAt: at,
      updatedAt: at,
      expiresAt: new Date(NOW + 30 * DAY_MS).toISOString(),
      byteSize: 1200,
      deletedAt: null
    },
    shareUrl: `https://share.onorca.dev/a/${slug}`
  }
}

function claudeEntry(
  id: string,
  title: string,
  daysAgo: number,
  snapshot: ClaudeArtifactSnapshot = { status: 'captured', entryPath: 'index.html', files: [] }
): ClaudeArtifactCatalogEntry {
  const at = new Date(NOW - daysAgo * DAY_MS).toISOString()
  const record: ClaudeArtifactRecord = {
    id,
    artifactUrl: `https://claude.ai/artifact/${id}`,
    title,
    typeUrl: null,
    renderMode: 'topo-copy',
    origin: {
      surface: 'terminal',
      worktreeId: 'repo-1::/src/app',
      paneKey: PANE_KEY,
      agentSessionId: null
    },
    versions: [{ versionId: 'v1', versionNumber: 1, publishedAt: at, snapshot }],
    createdAt: at,
    updatedAt: at
  }
  return { record, target: HOST }
}

function renderCollection(
  claude: readonly ClaudeArtifactCatalogEntry[],
  deleteClaudeArtifact = vi.fn()
): void {
  render(
    <TooltipProvider>
      <ArtifactCollection
        artifacts={[topoArtifact('quarterly', 'Quarterly report', 3)]}
        deleteBusy={false}
        deletingSlugs={new Set()}
        filterButtonRef={{ current: null }}
        restoreFocus={vi.fn()}
        selectedSlug={null}
        selectArtifact={vi.fn()}
        deleteArtifacts={vi.fn(async () => true)}
        clearSelectionRef={{ current: null }}
        hasMore={false}
        loading={false}
        loadingMore={false}
        loadMore={vi.fn()}
        claude={{ entries: claude, deletingKey: null, deleteClaudeArtifact }}
      />
    </TooltipProvider>
  )
}

function nameButton(title: string): HTMLElement {
  return screen.getByRole('button', { name: title, hidden: true })
}

/** The row holds its name, cells and actions; its name button is the keyboard path to open it. */
function rowFor(title: string): HTMLElement {
  const row = nameButton(title).closest<HTMLElement>('.grid')
  if (!row) {
    throw new Error(`No row for ${title}`)
  }
  return row
}

describe('ArtifactCollection with Claude artifacts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())
  beforeEach(() => {
    useAppStore.setState({
      claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL,
      worktreesByRepo: {
        'repo-1': [
          makeWorktree({ id: 'repo-1::/src/app', repoId: 'repo-1', displayName: 'checkout-flow' })
        ]
      },
      tabsByWorktree: {
        'repo-1::/src/app': [
          makeTerminalTab('tab-claude', 'repo-1::/src/app', 'Claude', { customTitle: 'Rediseño' })
        ]
      }
    })
  })
  afterEach(cleanup)
  afterEach(() => vi.restoreAllMocks())

  it('lists Claude rows beside Topo rows, newest first, with their origin and copy state', () => {
    renderCollection([claudeEntry('ClaudePage000001', 'Libreta', 1)])
    const names = screen.getAllByRole('button', { name: /^(Quarterly report|Libreta)$/ })
    expect(names.map((name) => name.textContent)).toEqual(['Libreta', 'Quarterly report'])
    const row = rowFor('Libreta')
    expect(within(row).getByText('Claude')).toBeInTheDocument()
    expect(within(row).getByText('Page')).toBeInTheDocument()
    expect(within(row).getByText('checkout-flow · Rediseño')).toBeInTheDocument()
    expect(within(row).getByText('Copied to Topo')).toBeInTheDocument()
    expect(within(row).queryByText(/Expires|left/)).toBeNull()
  })

  it('names the copy state of a page still copying and of a claude.ai-only artifact', () => {
    const viewer = claudeEntry('ClaudeDesign0001', 'Diseño', 2, { status: 'not-applicable' })
    renderCollection([
      claudeEntry('ClaudeCopying001', 'Copiando', 1, { status: 'pending' }),
      { ...viewer, record: { ...viewer.record, renderMode: 'claude-viewer' } }
    ])
    expect(within(rowFor('Copiando')).getByText('Copying…')).toBeInTheDocument()
    expect(within(rowFor('Diseño')).getByText('On claude.ai')).toBeInTheDocument()
  })

  it('filters by origin and searches across both', async () => {
    const user = userEvent.setup()
    renderCollection([claudeEntry('ClaudePage000001', 'Libreta', 1)])

    await user.click(screen.getByRole('radio', { name: 'Claude' }))
    expect(screen.queryByText('Quarterly report')).toBeNull()
    expect(rowFor('Libreta')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Topo' }))
    expect(screen.queryByText('Libreta')).toBeNull()
    expect(rowFor('Quarterly report')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'All' }))
    await user.type(screen.getByRole('textbox'), 'checkout')
    expect(rowFor('Libreta')).toBeInTheDocument()
    expect(screen.queryByText('Quarterly report')).toBeNull()

    await user.clear(screen.getByRole('textbox'))
    await user.type(screen.getByRole('textbox'), 'quarterly')
    expect(screen.queryByText('Libreta')).toBeNull()
    expect(rowFor('Quarterly report')).toBeInTheDocument()
  })

  it('opens a Claude row in the artifact panel over the app', async () => {
    const user = userEvent.setup()
    renderCollection([claudeEntry('ClaudePage000001', 'Libreta', 1)])
    await user.click(rowFor('Libreta'))
    expect(useAppStore.getState().claudeArtifactPanel).toMatchObject({
      recordId: 'ClaudePage000001',
      versionId: null,
      origin: {
        target: HOST,
        hostKey: null,
        worktreeId: 'repo-1::/src/app',
        artifact: {
          artifactUrl: 'https://claude.ai/artifact/ClaudePage000001',
          title: 'Libreta',
          kind: 'page',
          renderMode: 'topo-copy'
        }
      }
    })
  })

  it('offers open, copy and delete for a Claude row, but no sharing', async () => {
    const user = userEvent.setup()
    const deleteClaudeArtifact = vi.fn()
    const entry = claudeEntry('ClaudePage000001', 'Libreta', 1)
    renderCollection([entry], deleteClaudeArtifact)
    await user.click(within(rowFor('Libreta')).getByRole('button', { name: 'Artifact actions' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Copy link',
      'Open in browser',
      'Delete artifact'
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Delete artifact' }))
    expect(deleteClaudeArtifact).toHaveBeenCalledWith(entry)
    expect(useAppStore.getState().claudeArtifactPanel.recordId).toBeNull()
  })
})
