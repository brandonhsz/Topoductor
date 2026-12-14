import { describe, expect, it } from 'vitest'
import type { AgentListStatus } from '../../../src/shared/agent-status/presentation/agent-list-status'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { buildAgentList, DEFAULT_AGENT_LIST_VIEW } from './agent-list-model'
import { selectActiveAgents, selectAgentsNeedingYou } from './agent-list-rows'
import { computerProjectCatalog } from '../worktree/project-sections/computer-project-place'

const NOW = 1_000_000

function entry(paneKey: string, status: AgentListStatus, childOf?: string): HomeAgentEntry {
  const agent: RuntimeWorktreeAgentRow = {
    paneKey,
    parentPaneKey: childOf ?? null,
    state: 'done',
    agentType: 'claude',
    prompt: paneKey,
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW,
    updatedAt: NOW,
    activity: {
      listed: true,
      status,
      unread: false,
      clearable: false,
      sortAt: NOW,
      title: paneKey,
      ...(childOf ? { childOf } : {})
    }
  }
  return { worktreeId: 'wt', workspaceName: 'wt', repo: 'repo', branch: 'b', agent }
}

describe('buildAgentList Status grouping', () => {
  it('matches desktop Needs you and lists each agent once under its own status', () => {
    const agents = [
      entry('lead', 'waiting'),
      entry('worker-working', 'working', 'lead'),
      entry('worker-done', 'done', 'lead'),
      entry('worker-blocked', 'blocked', 'lead'),
      entry('worker-failed', 'failed', 'lead'),
      entry('asks', 'permission'),
      entry('failed', 'failed'),
      entry('unconfirmed', 'unconfirmed'),
      entry('interrupted', 'interrupted'),
      entry('working', 'monitoring')
    ]
    const input = {
      hosts: [{ id: 'host' }],
      hostStates: { host: 'connected' as const },
      worktreeInfo: { host: { hostId: 'host', totalWorktrees: 1, activeCount: 1, agents } },
      now: NOW
    }

    const { sections } = buildAgentList(input, {
      view: DEFAULT_AGENT_LIST_VIEW,
      hostFilter: null,
      query: ''
    })
    expect(
      sections.map((section) => [
        section.kind,
        section.rows.map((row) => [row.key.slice('host:'.length), row.workers.length])
      ])
    ).toEqual([
      [
        'needs-you',
        [
          ['lead', 0],
          ['worker-blocked', 0],
          ['asks', 0]
        ]
      ],
      [
        'failed',
        [
          ['worker-failed', 0],
          ['failed', 0],
          ['unconfirmed', 0]
        ]
      ],
      [
        'working',
        [
          ['worker-working', 0],
          ['working', 0]
        ]
      ],
      [
        'done',
        [
          ['interrupted', 0],
          ['worker-done', 0]
        ]
      ]
    ])

    expect(selectAgentsNeedingYou(input).map((row) => row.key.slice('host:'.length))).toEqual([
      'lead',
      'worker-blocked',
      'asks'
    ])
    expect(selectActiveAgents(input).map((row) => row.key.slice('host:'.length))).toEqual([
      'lead',
      'worker-blocked',
      'asks',
      'worker-working',
      'working'
    ])
  })
})

describe('buildAgentList workspace grouping', () => {
  it("keeps a relayed server's workspace apart from the desktop's own with the same worktree id", () => {
    const own = entry('desk-pane', 'working')
    const relayed = {
      ...entry('server-pane', 'working'),
      executionHost: { id: 'runtime:build-mac' as const, label: 'Build Mac' }
    }
    const { sections } = buildAgentList(
      {
        hosts: [{ id: 'host' }],
        hostStates: { host: 'connected' as const },
        worktreeInfo: {
          host: { hostId: 'host', totalWorktrees: 1, activeCount: 1, agents: [own, relayed] }
        },
        now: NOW
      },
      { view: { ...DEFAULT_AGENT_LIST_VIEW, groupBy: 'workspace' }, hostFilter: null, query: '' }
    )
    const workspaces = sections.filter((section) => section.kind === 'workspace')
    expect(workspaces.map((section) => section.rows.map((row) => row.entry.agent.paneKey))).toEqual(
      expect.arrayContaining([['desk-pane'], ['server-pane']])
    )
    expect(workspaces).toHaveLength(2)
  })
})

describe('buildAgentList Project grouping', () => {
  it('lists one remote project once across computers, naming each row its computer', () => {
    const on = (repoId: string, paneKey: string): HomeAgentEntry => ({
      ...entry(paneKey, 'working'),
      worktreeId: `${repoId}::/w`,
      repoId
    })
    const info = (hostId: string, agents: HomeAgentEntry[]) => ({
      hostId,
      totalWorktrees: 1,
      activeCount: 1,
      agents
    })
    const catalogOf = (repoId: string, projectId: string) =>
      computerProjectCatalog({
        repos: [{ id: repoId, displayName: 'web', path: '/w' }],
        projects: [{ id: projectId, displayName: 'Web' }],
        setups: [
          {
            id: `s-${repoId}`,
            projectId,
            hostId: 'local',
            repoId,
            path: '/w',
            displayName: 'web',
            setupMethod: 'legacy-repo'
          }
        ],
        projectOrderBy: 'manual'
      })
    const input = {
      hosts: [{ id: 'mac' }, { id: 'pc' }],
      hostStates: { mac: 'connected' as const, pc: 'connected' as const },
      worktreeInfo: { mac: info('mac', [on('r1', 'a')]), pc: info('pc', [on('r9', 'b')]) },
      now: NOW
    }
    const { sections } = buildAgentList(input, {
      view: { ...DEFAULT_AGENT_LIST_VIEW, groupBy: 'project' },
      hostFilter: null,
      query: '',
      projectCatalogs: {
        mac: catalogOf('r1', 'github:acme/web'),
        pc: catalogOf('r9', 'github:acme/web')
      }
    })
    expect(sections).toHaveLength(1)
    expect(sections[0]).toMatchObject({ title: 'Web', nameDesktop: true })
    expect(sections[0]?.hostId).toBeUndefined()
    expect(sections[0]?.rows).toHaveLength(2)
  })
})
