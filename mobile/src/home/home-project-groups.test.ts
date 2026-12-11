import { describe, expect, it } from 'vitest'
import type { ServedProjectSections } from '../../../src/shared/sidebar-list/catalog/project-section-catalog-schema'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { homeProjectGroups, type HomeProjectGroupsInput } from './home-project-groups'
import {
  computerProjectCatalog,
  type ComputerProjectCatalog
} from '../worktree/project-sections/computer-project-place'

function catalog(
  repos: { id: string; name: string; projectId?: string; hiddenAt?: number }[],
  projectOrderBy: ServedProjectSections['projectOrderBy'] = 'manual'
): ComputerProjectCatalog {
  const sections: ServedProjectSections = {
    repos: repos.map((repo) => ({
      id: repo.id,
      displayName: repo.name,
      path: `/src/${repo.id}`,
      ...(repo.hiddenAt ? { hiddenAt: repo.hiddenAt } : {})
    })),
    projects: [...new Set(repos.flatMap((repo) => (repo.projectId ? [repo.projectId] : [])))].map(
      (id) => ({ id, displayName: `Project ${id}` })
    ),
    setups: repos.flatMap((repo) =>
      repo.projectId
        ? [
            {
              id: `setup-${repo.id}`,
              projectId: repo.projectId,
              hostId: 'local',
              repoId: repo.id,
              path: `/src/${repo.id}`,
              displayName: repo.name,
              setupMethod: 'legacy-repo' as const
            }
          ]
        : []
    ),
    projectOrderBy
  }
  return computerProjectCatalog(sections)
}

function row(
  repoId: string,
  name: string,
  options: Partial<Pick<Worktree, 'sidebarStatus' | 'lastActivityAt' | 'isArchived' | 'botHome'>> &
    Pick<Partial<Worktree>, 'workspaceKind'> = {}
): Worktree {
  return {
    worktreeId: `${repoId}::/w/${name}`,
    repoId,
    repo: `repo-${repoId}`,
    branch: `refs/heads/${name}`,
    displayName: name,
    path: `/w/${name}`,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null,
    lastActivityAt: 0,
    ...options
  }
}

function info(hostId: string, rows: Worktree[], extra: Partial<HostWorktreeInfo> = {}) {
  return { hostId, totalWorktrees: rows.length, activeCount: 0, rows, ...extra }
}

function groups(input: Partial<HomeProjectGroupsInput>) {
  return homeProjectGroups({
    hosts: [{ id: 'mac', name: 'MacBook' }],
    worktreeInfo: {},
    catalogs: {},
    ...input
  })
}

const sectionKeys = (result: ReturnType<typeof homeProjectGroups>) =>
  result.sections.map((section) => section.key)

describe('homeProjectGroups', () => {
  it('lists every project with a workspace, nothing running included', () => {
    const result = groups({
      worktreeInfo: { mac: info('mac', [row('r1', 'a'), row('r2', 'b')]) },
      catalogs: {
        mac: catalog([
          { id: 'r1', name: 'web' },
          { id: 'r2', name: 'api' }
        ])
      }
    })
    expect(result.sections.map((section) => [section.label, section.rows.length])).toEqual([
      ['web', 1],
      ['api', 1]
    ])
    expect(result.computerCount).toBe(1)
  })

  it('merges one remote project across computers, relayed servers included', () => {
    const result = groups({
      hosts: [
        { id: 'mac', name: 'MacBook' },
        { id: 'linux', name: 'Linux box' }
      ],
      worktreeInfo: {
        mac: info('mac', [row('r1', 'mac-ws', { lastActivityAt: 10 })], {
          relayedRows: [
            { host: { id: 'runtime:srv', label: 'Topoductor' }, rows: [row('s1', 'srv-ws')] }
          ]
        }),
        linux: info('linux', [row('r9', 'linux-ws', { lastActivityAt: 20 })])
      },
      catalogs: {
        mac: catalog([{ id: 'r1', name: 'web', projectId: 'github:acme/web' }]),
        linux: catalog([{ id: 'r9', name: 'web-clone', projectId: 'github:acme/web' }])
      }
    })
    expect(sectionKeys(result)).toEqual(['project:github:acme/web', 'mac:runtime:srv|repo:s1'])
    expect(result.sections[0]?.rows.map((entry) => entry.computer)).toEqual([
      'Linux box',
      'MacBook'
    ])
    expect(result.sections[1]?.rows[0]).toMatchObject({
      hostId: 'mac',
      computer: 'Topoductor',
      executionHost: { id: 'runtime:srv', label: 'Topoductor' }
    })
    expect(result.computerCount).toBe(3)
  })

  it('keeps host-local projects and repos apart per computer', () => {
    const result = groups({
      hosts: [
        { id: 'mac', name: 'MacBook' },
        { id: 'linux', name: 'Linux box' }
      ],
      worktreeInfo: {
        mac: info('mac', [row('r1', 'a')]),
        linux: info('linux', [row('r1', 'b')])
      },
      catalogs: { mac: catalog([{ id: 'r1', name: 'notes', projectId: 'repo:r1' }]) }
    })
    expect(sectionKeys(result)).toEqual(['mac|project:repo:r1', 'linux|repo:r1'])
  })

  it('orders rows needing you, then working, then the most recent', () => {
    const result = groups({
      worktreeInfo: {
        mac: info('mac', [
          row('r1', 'old', { lastActivityAt: 5 }),
          row('r1', 'new', { lastActivityAt: 50 }),
          row('r1', 'busy', { sidebarStatus: 'working', lastActivityAt: 1 }),
          row('r1', 'asks', { sidebarStatus: 'permission', lastActivityAt: 2 })
        ])
      }
    })
    const [section] = result.sections
    expect(section?.rows.map((entry) => entry.row.displayName)).toEqual([
      'asks',
      'busy',
      'new',
      'old'
    ])
    expect(section?.needsYouCount).toBe(1)
  })

  it("puts projects needing you first, then the desktop's own order", () => {
    const result = groups({
      worktreeInfo: {
        mac: info('mac', [
          row('r3', 'c', { lastActivityAt: 90 }),
          row('r2', 'b', { sidebarStatus: 'permission' }),
          row('r1', 'a')
        ])
      },
      catalogs: {
        mac: catalog([
          { id: 'r1', name: 'first' },
          { id: 'r2', name: 'second' },
          { id: 'r3', name: 'third' }
        ])
      }
    })
    expect(result.sections.map((section) => section.label)).toEqual(['second', 'first', 'third'])
  })

  it('orders by recency where the desktop does, or has no catalog yet', () => {
    const rows = [row('r1', 'a', { lastActivityAt: 1 }), row('r2', 'b', { lastActivityAt: 9 })]
    const recent = groups({
      worktreeInfo: { mac: info('mac', rows) },
      catalogs: {
        mac: catalog(
          [
            { id: 'r1', name: 'first' },
            { id: 'r2', name: 'second' }
          ],
          'recent'
        )
      }
    })
    expect(recent.sections.map((section) => section.label)).toEqual(['second', 'first'])
    const uncataloged = groups({ worktreeInfo: { mac: info('mac', rows) } })
    expect(uncataloged.sections.map((section) => section.label)).toEqual(['repo-r2', 'repo-r1'])
  })

  it('leaves out archived workspaces, bot homes and hidden projects; keeps folder workspaces', () => {
    const result = groups({
      worktreeInfo: {
        mac: info('mac', [
          row('r1', 'gone', { isArchived: true }),
          row('r1', 'bot', { botHome: true }),
          row('r2', 'hidden'),
          row('r3', 'notes', { workspaceKind: 'folder-workspace' }),
          row('', 'loose')
        ])
      },
      catalogs: {
        mac: catalog([
          { id: 'r1', name: 'web' },
          { id: 'r2', name: 'secret', hiddenAt: 1 },
          { id: 'r3', name: 'docs' }
        ])
      }
    })
    expect(result.sections.map((section) => [section.label, section.rows.length])).toEqual([
      ['docs', 1],
      ['loose', 1]
    ])
  })

  it('lists nothing for a computer whose rows have not been read', () => {
    const result = groups({
      worktreeInfo: { mac: { hostId: 'mac', totalWorktrees: 4, activeCount: 1 } }
    })
    expect(result).toEqual({ sections: [], computerCount: 0 })
  })
})
