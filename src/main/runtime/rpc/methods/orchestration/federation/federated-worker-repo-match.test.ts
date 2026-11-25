import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../../../../../shared/orchestration/orchestration-runtime-capabilities'
import type { Repo } from '../../../../../../shared/repo-types'
import { TopoRuntimeService } from '../../../../topo-runtime'
import { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import '../../../../orchestration/db/contract-constants'
import '../../../../orchestration/db/messages/mailbox-routing-page'
import '../../../../orchestration/db/dispatch-row-writer'
import '../../../../orchestration/db/attempt-outcome-projection'
import type { OrchestrationEnvironmentTransport } from '../../../../orchestration/federation/environment-transport'
import { RpcDispatcher } from '../../../dispatcher'
import { ORCHESTRATION_METHODS } from '../orchestration'
import { configureFederationWorkerRuntime } from './federation-runtime.test-support'
import { olderPeerStatusResponse } from './federation-peer-capabilities.test-support'
import { resolveCallerRepoOnServer, selectMatchingServerRepo } from './federated-worker-repo-match'

function repo(id: string, fields: Partial<Repo> = {}): Repo {
  return {
    id,
    path: `/srv/${id}`,
    displayName: id,
    badgeColor: 'blue',
    addedAt: 1,
    kind: 'git',
    ...fields
  }
}

const remoteIdentity = (canonicalKey: string) => ({
  canonicalKey,
  remoteName: 'origin',
  remoteUrl: `git@${canonicalKey}.git`
})

describe('selectMatchingServerRepo', () => {
  const caller = repo('local', {
    path: '/Users/me/code/topo',
    displayName: 'Topo',
    gitRemoteIdentity: remoteIdentity('github.com/acme/topo')
  })

  it('prefers the same git remote over a same-named project', () => {
    const sameRemote = repo('remote-a', {
      displayName: 'renamed',
      gitRemoteIdentity: remoteIdentity('GitHub.com/acme/topo')
    })
    expect(selectMatchingServerRepo(caller, [repo('Topo'), sameRemote])).toEqual({
      repo: sameRemote
    })
  })

  it('falls back to the project name, then the folder name', () => {
    const named = repo('remote-b', { displayName: 'topo' })
    expect(selectMatchingServerRepo(caller, [repo('other'), named])).toEqual({ repo: named })
    const folder = repo('remote-c', { displayName: 'checkout', path: 'C:\\src\\topo\\' })
    expect(selectMatchingServerRepo(caller, [repo('other'), folder])).toEqual({ repo: folder })
  })

  it('refuses to guess between several matches or none', () => {
    const twins = [repo('a', { displayName: 'Topo' }), repo('b', { displayName: 'Topo' })]
    expect(selectMatchingServerRepo(caller, twins)).toEqual({ candidates: twins })
    expect(selectMatchingServerRepo(caller, [repo('other')])).toEqual({
      candidates: [repo('other')]
    })
  })
})

describe('resolveCallerRepoOnServer', () => {
  function runtimeFor(callerWorktreeId: string, callerRepo: Repo) {
    return {
      showTerminal: vi.fn().mockResolvedValue({ worktreeId: callerWorktreeId }),
      getOrchestrationDispatchAuthority: vi.fn(),
      showManagedWorktree: vi.fn().mockResolvedValue({ repoId: callerRepo.id }),
      showRepo: vi.fn().mockResolvedValue(callerRepo)
    } as never
  }

  it('names the matched server project by id', async () => {
    await expect(
      resolveCallerRepoOnServer({
        runtime: runtimeFor('local::wt', repo('local', { displayName: 'api' })),
        from: 'term_coord',
        callerSession: undefined,
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [repo('srv-api', { displayName: 'api' })] })
      })
    ).resolves.toBe('id:srv-api')
  })

  it('lists the choices when nothing matches', async () => {
    await expect(
      resolveCallerRepoOnServer({
        runtime: runtimeFor('local::wt', repo('local', { displayName: 'api' })),
        from: 'term_coord',
        callerSession: undefined,
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [repo('srv-web', { displayName: 'web' })] })
      })
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--repo id:srv-web (web)')
    })
  })

  it('refuses a matched folder project and a multi-repo folder caller', async () => {
    await expect(
      resolveCallerRepoOnServer({
        runtime: runtimeFor('local::wt', repo('local', { displayName: 'notes' })),
        from: 'term_coord',
        callerSession: undefined,
        serverName: 'linux-box',
        listServerRepos: async () => ({
          repos: [repo('srv-notes', { displayName: 'notes', kind: 'folder' })]
        })
      })
    ).rejects.toMatchObject({ message: expect.stringContaining('is a folder project') })
    await expect(
      resolveCallerRepoOnServer({
        runtime: runtimeFor('folder:fw1', repo('local')),
        from: 'term_coord',
        callerSession: undefined,
        serverName: 'linux-box',
        listServerRepos: async () => ({ repos: [] })
      })
    ).rejects.toMatchObject({ message: expect.stringContaining('spans several projects') })
  })
})

describe('remote worker-start without --repo', () => {
  let homeDb: OrchestrationDb
  let workerDb: OrchestrationDb
  let homeRuntime: TopoRuntimeService
  let attachParams: Record<string, unknown> | undefined

  beforeEach(() => {
    homeDb = new OrchestrationDb(':memory:')
    workerDb = new OrchestrationDb(':memory:')
    const workerRuntime = new TopoRuntimeService()
    workerRuntime.setOrchestrationDb(workerDb)
    configureFederationWorkerRuntime(workerRuntime)
    const workerDispatcher = new RpcDispatcher({
      runtime: workerRuntime,
      methods: ORCHESTRATION_METHODS
    })
    attachParams = undefined
    const transport: OrchestrationEnvironmentTransport = {
      resolve: () => ({
        environmentId: 'environment_linux',
        name: 'linux-box',
        peerFingerprint: 'linux_peer_fingerprint'
      }),
      call: async (_selector, method, params, _timeoutMs, envelope) => {
        if (method === 'status.get') {
          return olderPeerStatusResponse(workerRuntime, {
            newCapabilities: true,
            durableRelease: true,
            autoRelease: true
          })
        }
        if (method === 'repo.list') {
          return {
            id: 'repo_list',
            ok: true,
            result: {
              repos: [
                repo('windows-repo', {
                  displayName: 'Windows repo',
                  gitRemoteIdentity: remoteIdentity('github.com/acme/app')
                }),
                repo('other-repo', { displayName: 'Other' })
              ]
            },
            _meta: { runtimeId: workerRuntime.getRuntimeId() }
          }
        }
        if (method === 'orchestration.federationAttachStart') {
          attachParams = params as Record<string, unknown>
        }
        return await workerDispatcher.dispatch({
          id: `remote_${method}`,
          authToken: 'run-home-device-token',
          method,
          params,
          orchestrationContractVersion: envelope?.orchestrationContractVersion,
          orchestrationRequestId: envelope?.orchestrationRequestId
        })
      }
    }
    homeRuntime = new TopoRuntimeService(null, undefined, {
      orchestrationEnvironmentTransport: transport
    })
    homeRuntime.setOrchestrationDb(homeDb)
    vi.spyOn(homeRuntime, 'getTerminalPaneKey').mockImplementation((handle) =>
      handle === 'term_coord' ? 'tab_coord:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' : null
    )
    vi.spyOn(homeRuntime, 'showTerminal').mockResolvedValue({
      handle: 'term_coord',
      worktreeId: 'local-app::/Users/me/app'
    } as never)
    vi.spyOn(homeRuntime, 'showManagedWorktree').mockResolvedValue({
      id: 'local-app::/Users/me/app',
      repoId: 'local-app'
    } as never)
    vi.spyOn(homeRuntime, 'showRepo').mockResolvedValue(
      repo('local-app', {
        displayName: 'app',
        path: '/Users/me/app',
        gitRemoteIdentity: remoteIdentity('github.com/acme/app')
      })
    )
  })

  afterEach(() => {
    homeRuntime.stopOrchestrationFederationRelay()
    homeDb.close()
    workerDb.close()
  })

  it("creates the worker in the server project matching the caller's repo", async () => {
    const dispatcher = new RpcDispatcher({ runtime: homeRuntime, methods: ORCHESTRATION_METHODS })
    const response = await dispatcher.dispatch({
      id: 'rpc_delegate',
      authToken: 'coordinator-token',
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationRequestId: 'request_delegate',
      method: 'orchestration.workerStart',
      params: {
        spec: 'Run the Linux-only test suite and report failures',
        from: 'term_coord',
        on: 'linux-box',
        worktree: 'new-top-level',
        agent: 'codex'
      }
    })

    expect(attachParams).toMatchObject({ repo: 'id:windows-repo', worktree: 'new-top-level' })
    expect(response).toMatchObject({ ok: true })
    // The caller became the coordinator of the Run it created, so worker_done wakes it.
    const runId = (response as { result: { runId: string } }).result.runId
    expect(homeDb.getRun(runId)).toMatchObject({ coordinator_handle: 'term_coord' })
  })
})
