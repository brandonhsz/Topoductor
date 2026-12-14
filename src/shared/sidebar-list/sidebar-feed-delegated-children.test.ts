import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import type { Repo } from '../repository/repo-types'
import { NO_WORKSPACE_ROW_FILTERS } from '../workspace-view/workspace-row-filters'
import type { WorktreeLineage, WorktreeLineageOrigin } from '../worktree/lineage-types'
import type { Worktree } from '../worktree/types'
import { normalizePairedServerRow } from './feed-facts/paired-server-rows'
import type { SidebarFeedDomains } from './feed/sidebar-feed-domains'
import { buildSidebarFeedRows, type SidebarFeedView } from './feed/sidebar-feed-rows'
import { buildWorkspaceRows } from './feed-facts/workspace-rows'

function worktree(path: string): Worktree {
  return {
    id: `r::${path}`,
    hostId: 'local',
    instanceId: path,
    repoId: 'r',
    path,
    head: 'abc',
    branch: `refs/heads${path}`,
    isBare: false,
    isMainWorktree: false,
    displayName: path,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  }
}

function lineageOf(child: Worktree, origin: WorktreeLineageOrigin): WorktreeLineage {
  return {
    worktreeId: child.id,
    worktreeInstanceId: child.instanceId ?? '',
    parentWorktreeId: 'r::/p',
    parentWorktreeInstanceId: '/p',
    origin,
    capture: { source: 'manual-action', confidence: 'explicit' },
    createdAt: 0
  }
}

function domains(overrides: Partial<SidebarFeedDomains>): SidebarFeedDomains {
  return {
    workspaces: new Map(),
    activity: new Map(),
    review: new Map(),
    creations: new Map(),
    pairedServerHosts: new Map(),
    pairedServerRows: new Map(),
    repoIcons: new Map(),
    desktop: null,
    projectCatalog: null,
    retention: null,
    ...overrides
  }
}

/** Each parent row's [child count, delegated child count]. */
function parentCounts(
  feed: SidebarFeedDomains,
  repos: Repo[],
  groupBy: SidebarFeedView['groupBy'] = 'none'
) {
  const built = buildSidebarFeedRows(
    feed,
    { repos, projectGroups: [], projectGrouping: { projects: [], projectHostSetups: [] } },
    {
      groupBy,
      sortBy: 'recent',
      projectOrderBy: 'manual',
      collapsedGroups: new Set(),
      filters: NO_WORKSPACE_ROW_FILTERS,
      workspaceHostScope: 'all',
      visibleWorkspaceHostIds: null,
      workspaceStatuses: [],
      pinnedDisplayPolicy: 'single-location',
      defaultHostId: LOCAL_EXECUTION_HOST_ID,
      hostLabelOverrides: new Map(),
      localHostLabel: 'This computer'
    }
  )
  return built.sectionRows.flatMap((row) =>
    row.type === 'item' && row.lineageChildCount > 0
      ? [[row.lineageChildCount, row.lineageDelegatedChildCount]]
      : []
  )
}

const repos: Repo[] = [{ id: 'r', path: '/r', displayName: 'r', badgeColor: '', addedAt: 0 }]

describe('buildSidebarFeedRows counts orchestration children as delegates', () => {
  it.each([
    ['none', false],
    ['repo', false],
    ['repo', true]
  ] as const)(
    'splits a host’s own children by the origin of their lineage (group by %s, pinned %s)',
    (groupBy, isPinned) => {
      const parent = { ...worktree('/p'), isPinned }
      const children = ['/a', '/b', '/c'].map(worktree)
      const origins: WorktreeLineageOrigin[] = ['manual', 'orchestration', 'orchestration']
      const workspaces = buildWorkspaceRows({
        worktrees: [parent, ...children],
        folderWorkspaces: [],
        repos,
        lineageById: Object.fromEntries(
          children.map((child, index) => [child.id, lineageOf(child, origins[index])])
        )
      })
      expect(parentCounts(domains({ workspaces }), repos, groupBy)).toEqual([[3, 2]])
    }
  )

  it('leaves the count off a parent without delegates', () => {
    const child = worktree('/a')
    const workspaces = buildWorkspaceRows({
      worktrees: [worktree('/p'), child],
      folderWorkspaces: [],
      repos,
      lineageById: { [child.id]: lineageOf(child, 'cli') }
    })
    expect(parentCounts(domains({ workspaces }), repos)).toEqual([[1, undefined]])
  })

  it('reads the delegated fact a paired server lists with its rows', () => {
    const rows = [
      { worktreeId: 'r::/p', worktreeInstanceId: 'p' },
      ...['/a', '/b'].map((path, index) => ({
        worktreeId: `r::${path}`,
        worktreeInstanceId: path,
        parentWorktreeId: 'r::/p',
        lineageWorktreeInstanceId: path,
        parentWorktreeInstanceId: 'p',
        ...(index === 0 ? { delegated: true } : {})
      }))
    ].flatMap((row) => normalizePairedServerRow('runtime:a', { repoId: 'r', ...row }) ?? [])
    const feed = domains({
      pairedServerHosts: new Map([['runtime:a', { freshness: 'live', host: null }]]),
      pairedServerRows: new Map(rows.map((row) => [row.key, row]))
    })
    const serverRepos: Repo[] = [{ ...repos[0], executionHostId: 'runtime:a' }]
    expect(parentCounts(feed, serverRepos)).toEqual([[2, 1]])
  })
})
