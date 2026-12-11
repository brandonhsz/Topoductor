import { describe, expect, it } from 'vitest'
import type { ServedProjectSections } from '../../../src/shared/sidebar-list/catalog/project-section-catalog-schema'
import type { AgentListRow } from '../agents/agent-list-rows'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import type { HomeBotRow } from './bots/home-bot-rows'
import { BOTS_SECTION_KEY, homeProjectGroups, OTHER_SECTION_KEY } from './home-project-groups'
import {
  computerProjectCatalog,
  type ComputerProjectCatalog
} from '../worktree/project-sections/computer-project-place'

function catalog(
  repos: { id: string; name: string; projectId?: string }[]
): ComputerProjectCatalog {
  const sections: ServedProjectSections = {
    repos: repos.map((repo) => ({ id: repo.id, displayName: repo.name, path: `/src/${repo.id}` })),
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
    projectOrderBy: 'manual'
  }
  return computerProjectCatalog(sections)
}

function agent(
  hostId: string,
  repoId: string,
  options: { needsYou?: boolean; timeAt?: number; bot?: boolean } = {}
): AgentListRow {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: grouping reads only these fields.
  return {
    key: `${hostId}:${repoId}:${options.timeAt ?? 0}`,
    hostId,
    entry: {
      worktreeId: `${repoId}::/w/${repoId}`,
      workspaceName: `ws-${repoId}`,
      repoId,
      repo: `repo-${repoId}`,
      branch: 'main',
      agent: { paneKey: 'p' },
      ...(options.bot ? { bot: { id: 'b', name: 'Bot', avatar: null } } : {})
    },
    dotState: options.needsYou ? 'permission' : 'working',
    stale: false,
    timeAt: options.timeAt ?? 0
  } as unknown as AgentListRow
}

function bot(pairedHostId: string, activityAt: number): HomeBotRow {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: grouping reads only these fields.
  return { key: `bot-${pairedHostId}`, pairedHostId, needsYou: 0, activityAt } as HomeBotRow
}

function run(hostId: string, worktreeId: string, status: HomeWorkflowRun['status']) {
  const at = 50
  return {
    id: `${hostId}-${worktreeId}-${status}`,
    flowId: 'f',
    flowName: 'Flow',
    worktreeId,
    status,
    pendingCount: 0,
    createdAt: at,
    updatedAt: at,
    hostId
  } satisfies HomeWorkflowRun
}

describe('homeProjectGroups', () => {
  it('merges one remote project across computers', () => {
    const sections = homeProjectGroups({
      agents: [agent('mac', 'r1', { timeAt: 10 }), agent('linux', 'r9', { timeAt: 20 })],
      workflowRuns: [],
      bots: [],
      catalogs: {
        mac: catalog([{ id: 'r1', name: 'web', projectId: 'github:acme/web' }]),
        linux: catalog([{ id: 'r9', name: 'web-clone', projectId: 'github:acme/web' }])
      }
    })
    expect(sections).toHaveLength(1)
    expect(sections[0]).toMatchObject({
      key: 'project:github:acme/web',
      label: 'Project github:acme/web',
      activityAt: 20
    })
    expect(sections[0]?.agents.map((row) => row.hostId)).toEqual(['mac', 'linux'])
  })

  it('keeps host-local projects and loose repos apart per computer', () => {
    const sections = homeProjectGroups({
      agents: [agent('mac', 'r1'), agent('linux', 'r1'), agent('mac', 'r2')],
      workflowRuns: [],
      bots: [],
      catalogs: {
        mac: catalog([
          { id: 'r1', name: 'notes', projectId: 'repo:r1' },
          { id: 'r2', name: 'loose' }
        ])
      }
    })
    expect(sections.map((section) => [section.key, section.label]).sort()).toEqual([
      ['linux|repo:r1', 'repo-r1'],
      ['mac|project:repo:r1', 'Project repo:r1'],
      ['mac|repo:r2', 'loose']
    ])
  })

  it('files workflow runs by their workspace, asking ones as your turn', () => {
    const sections = homeProjectGroups({
      agents: [],
      workflowRuns: [
        run('mac', 'r1::/w/a', 'waiting'),
        run('mac', 'r1::/w/b', 'running'),
        run('mac', 'r1::/w/c', 'completed'),
        run('mac', '', 'running')
      ],
      bots: [],
      catalogs: {},
      repoNameOf: (_hostId, repoId) => (repoId === 'r1' ? 'web' : undefined)
    })
    expect(sections.map((section) => section.key)).toEqual(['mac|repo:r1', OTHER_SECTION_KEY])
    expect(sections[0]).toMatchObject({ label: 'web', needsYou: true })
    expect(sections[0]?.asks).toHaveLength(1)
    expect(sections[0]?.runs).toHaveLength(1)
  })

  it('puts sections needing the user first, then the most recent', () => {
    const sections = homeProjectGroups({
      agents: [
        agent('mac', 'new', { timeAt: 30 }),
        agent('mac', 'old', { timeAt: 5, needsYou: true })
      ],
      workflowRuns: [],
      bots: [bot('mac', 40)],
      catalogs: {}
    })
    expect(sections.map((section) => section.key)).toEqual([
      'mac|repo:old',
      BOTS_SECTION_KEY,
      'mac|repo:new'
    ])
  })

  it("lists a bot's own chat only where its computer lists no bots", () => {
    const listed = homeProjectGroups({
      agents: [agent('mac', 'home', { bot: true }), agent('linux', 'home', { bot: true })],
      workflowRuns: [],
      bots: [bot('mac', 0)],
      catalogs: {}
    })
    expect(listed).toHaveLength(1)
    expect(listed[0]?.agents.map((row) => row.hostId)).toEqual(['linux'])
    expect(listed[0]?.bots).toHaveLength(1)
  })
})
