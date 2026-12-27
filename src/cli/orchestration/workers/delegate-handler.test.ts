import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCHESTRATION_HANDLERS } from '../orchestration-handlers'
import { RuntimeClient } from '../../runtime/client'
import { resolveDelegatePlacement } from './delegate-handler'
import { ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'

const client = new RuntimeClient('/tmp/topo-delegate', 60_000, null, null)
function okFixture(id: string, result: unknown) {
  return { id, ok: true as const, result, _meta: { runtimeId: 'rt_delegate' } }
}

const COORDINATOR_WORKTREE = { id: 'repo::/tmp/coord', repoId: 'repo', path: '/tmp/coord' }

function clientWithRepoKind(kind: string | Error) {
  return {
    call: vi.fn(async (_method: 'repo.show', _params: { repo: string }) => {
      if (kind instanceof Error) {
        throw kind
      }
      return { result: { repo: { kind } } }
    })
  }
}

describe('resolveDelegatePlacement', () => {
  it("nests a server's worktree under the caller's workspace, top-level without one", async () => {
    const repoClient = clientWithRepoKind('folder')
    const place = (env: NodeJS.ProcessEnv) =>
      resolveDelegatePlacement({ on: 'linux-box', repo: undefined, client: repoClient, env })
    await expect(place({ TOPO_WORKTREE_ID: 'repo-1::/tmp/coord' })).resolves.toBe('new-child')
    await expect(place({ TOPO_WORKSPACE_ID: 'folder:fw1' })).resolves.toBe('new-child')
    await expect(place({ TOPO_AGENT_SESSION_ID: 'claude_1' })).resolves.toBe('new-child')
    await expect(place({ TOPO_TERMINAL_HANDLE: 'term_1' })).resolves.toBe('new-child')
    await expect(place({})).resolves.toBe('new-top-level')
    expect(repoClient.call).not.toHaveBeenCalled()
  })

  it("nests under the caller's git worktree and stays in a folder project", async () => {
    const env = { TOPO_WORKTREE_ID: 'repo-1::/tmp/coord' }
    await expect(
      resolveDelegatePlacement({
        on: undefined,
        repo: undefined,
        client: clientWithRepoKind('git'),
        env
      })
    ).resolves.toBe('new-child')
    const folderClient = clientWithRepoKind('folder')
    await expect(
      resolveDelegatePlacement({ on: undefined, repo: undefined, client: folderClient, env })
    ).resolves.toBe('current')
    expect(folderClient.call).toHaveBeenCalledWith('repo.show', { repo: 'id:repo-1' })
  })

  it('stays in a multi-repo folder workspace unless a repo is named', async () => {
    const env = { TOPO_WORKSPACE_ID: 'folder:fw1' }
    const repoClient = clientWithRepoKind('git')
    await expect(
      resolveDelegatePlacement({ on: undefined, repo: undefined, client: repoClient, env })
    ).resolves.toBe('current')
    await expect(
      resolveDelegatePlacement({ on: undefined, repo: 'id:api', client: repoClient, env })
    ).resolves.toBe('new-child')
  })

  it('leaves an unreadable caller project to worker-start', async () => {
    await expect(
      resolveDelegatePlacement({
        on: undefined,
        repo: undefined,
        client: clientWithRepoKind(new Error('offline')),
        env: { TOPO_WORKTREE_ID: 'repo-1::/tmp/coord' }
      })
    ).resolves.toBe('new-child')
  })
})

describe('orchestration delegate', () => {
  const calls: { method: string; params: unknown }[] = []

  beforeEach(() => {
    calls.length = 0
    vi.stubEnv('TOPO_TERMINAL_HANDLE', 'term_coord')
    vi.stubEnv('TOPO_PANE_KEY', '')
    vi.stubEnv('TOPO_AGENT_SESSION_ID', undefined)
    vi.stubEnv('TOPO_STRUCTURED_SESSION', '')
    vi.stubEnv('TOPO_WORKSPACE_ID', '')
    vi.stubEnv('TOPO_WORKTREE_ID', '')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(client, 'call').mockImplementation(async (method: string, params?: unknown) => {
      calls.push({ method, params })
      if (method === 'worktree.list') {
        return okFixture('req_list', { worktrees: [COORDINATOR_WORKTREE] })
      }
      if (method === 'folderWorkspace.list') {
        return okFixture('req_folders', { folderWorkspaces: [] })
      }
      if (method === 'terminal.resolveIdentity') {
        return okFixture('req_identity', { identity: { live: true } })
      }
      if (method === 'status.get') {
        return okFixture('req_status', {
          capabilities: [ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY]
        })
      }
      if (method === 'orchestration.workerStart') {
        return okFixture('req_start', {
          runId: 'run_1',
          taskId: 'task_1',
          dispatchId: 'ctx_1',
          state: 'ready',
          effects: [],
          residualResources: []
        })
      }
      if (method === 'orchestration.workerRetain') {
        return okFixture('req_retain', { state: 'retained' })
      }
      throw new Error(`Unexpected RPC: ${method}`)
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    process.exitCode = undefined
  })

  it('starts a worker on the environment as the caller, leaving the repo for the server to match', async () => {
    await ORCHESTRATION_HANDLERS['orchestration delegate']({
      flags: new Map<string, string | boolean>([
        ['spec', 'Run the GPU benchmarks'],
        ['on', 'linux-box'],
        ['agent', 'claude']
      ]),
      client,
      cwd: '/tmp/coord/src',
      json: true
    })

    const start = calls.find((call) => call.method === 'orchestration.workerStart')
    expect(start?.params).toMatchObject({
      spec: 'Run the GPU benchmarks',
      on: 'linux-box',
      worktree: 'new-child',
      agent: 'claude',
      from: 'term_coord'
    })
    expect(start?.params).not.toHaveProperty('repo', expect.anything())
  })

  it('keeps an explicit placement and repo', async () => {
    await ORCHESTRATION_HANDLERS['orchestration delegate']({
      flags: new Map<string, string | boolean>([
        ['spec', 'Fix the flaky test'],
        ['agent', 'codex'],
        ['worktree', 'current'],
        ['model', 'gpt-5']
      ]),
      client,
      cwd: '/tmp/coord/src',
      json: true
    })

    expect(calls.find((call) => call.method === 'orchestration.workerStart')?.params).toMatchObject(
      { worktree: 'current', agent: 'codex', model: 'gpt-5' }
    )
  })
})
