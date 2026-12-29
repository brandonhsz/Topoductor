import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TopoRuntimeService } from '../../../../topo-runtime'
import { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import '../../../../orchestration/db/contract-constants'
import '../../../../orchestration/db/messages/mailbox-routing-page'
import '../../../../orchestration/db/dispatch-row-writer'
import '../../../../orchestration/db/attempt-outcome-projection'
import type { OrchestrationEnvironmentTransport } from '../../../../orchestration/federation/environment-transport'
import { RpcDispatcher } from '../../../dispatcher'
import type { RpcCallerScope } from '../../../callers/rpc-caller-scope'
import { statusForCallerScope } from '../../../limited-access/limited-access-status'
import { ORCHESTRATION_METHODS } from '../orchestration'
import { createFederationWorkerStartRequest as startRequest } from './federation-request.test-support'
import { configureFederationWorkerRuntime } from './federation-runtime.test-support'

const HOME_DEVICE = 'home-device'
const LIMITED: RpcCallerScope = {
  kind: 'runtime-paired',
  grants: [],
  limited: { ownerDeviceIds: [HOME_DEVICE] }
}

describe('orchestration federation onto a server paired with limited access', () => {
  const databases: OrchestrationDb[] = []
  let homeDb: OrchestrationDb
  let workerRuntime: TopoRuntimeService
  let homeRuntime: TopoRuntimeService
  let homeDispatcher: RpcDispatcher
  let workerCalls: { method: string; ok: boolean; code?: string }[]

  beforeEach(() => {
    homeDb = new OrchestrationDb(':memory:')
    const workerDb = new OrchestrationDb(':memory:')
    databases.push(homeDb, workerDb)
    workerRuntime = new TopoRuntimeService()
    workerRuntime.parts.crew.setOrchestrationDb(workerDb)
    const workerDispatcher = new RpcDispatcher({
      runtime: workerRuntime,
      methods: ORCHESTRATION_METHODS,
      callerScope: LIMITED
    })
    workerCalls = []
    const transport: OrchestrationEnvironmentTransport = {
      resolve: () => ({
        environmentId: 'environment_windows',
        name: 'windows',
        peerFingerprint: 'windows_peer_fingerprint',
        pairingRevision: 73
      }),
      call: async (_selector, method, params, _timeoutMs, envelope) => {
        if (method === 'status.get') {
          return {
            id: 'status',
            ok: true,
            // As status.get answers this link: without what limited access refuses.
            result: statusForCallerScope(workerRuntime.parts.host.getStatus(), LIMITED),
            _meta: { runtimeId: workerRuntime.parts.host.getRuntimeId() }
          }
        }
        const response = await workerDispatcher.dispatch(
          {
            id: `remote_${method}`,
            authToken: 'unused',
            method,
            params,
            orchestrationContractVersion: envelope?.orchestrationContractVersion,
            orchestrationRequestId: envelope?.orchestrationRequestId
          },
          {
            authenticatedCallerFingerprint: 'home-fingerprint',
            pairedDeviceId: HOME_DEVICE,
            clientId: HOME_DEVICE,
            clientKind: 'runtime'
          }
        )
        workerCalls.push({
          method,
          ok: response.ok,
          ...(response.ok ? {} : { code: response.error.code })
        })
        return response
      }
    }
    homeRuntime = new TopoRuntimeService(null, undefined, {
      orchestrationEnvironmentTransport: transport
    })
    homeRuntime.parts.crew.setOrchestrationDb(homeDb)
    homeDispatcher = new RpcDispatcher({ runtime: homeRuntime, methods: ORCHESTRATION_METHODS })
    vi.spyOn(homeRuntime.parts.records, 'getTerminalPaneKey').mockImplementation((handle) =>
      handle === 'term_coord' ? 'tab_coord:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' : null
    )
    configureFederationWorkerRuntime(workerRuntime)
  })

  afterEach(() => {
    homeRuntime.parts.orchestration.stopOrchestrationFederationRelay()
    for (const db of databases.splice(0)) {
      db.close()
    }
  })

  function createHomeTask() {
    const run = homeDb.runs.createRun({
      objective: 'Mac to Windows',
      coordinatorHandle: 'term_coord',
      coordinatorPaneKey: 'tab_coord:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    })
    return homeDb.tasks.createTask({ spec: 'Audit Windows behavior', runId: run.id })
  }

  it('starts a worker in a new workspace it owns, without running setup', async () => {
    const task = createHomeTask()
    const started = await homeDispatcher.dispatch(startRequest(task.id))

    expect(started.ok).toBe(true)
    expect(workerCalls).toContainEqual({ method: 'orchestration.federationAttachStart', ok: true })
    expect(workerRuntime.parts.workspaceCreation.createManagedWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        setupDecision: 'skip',
        creatorProvenance: { kind: 'paired-device', deviceId: HOME_DEVICE }
      })
    )

    const dispatch = homeDb.dispatches.getDispatchContext(task.id)!
    const shown = await homeDispatcher.dispatch({
      id: 'show',
      authToken: 'unused',
      method: 'orchestration.workerShow',
      params: { dispatch: dispatch.id }
    })
    expect(shown.ok).toBe(true)
  })

  it('refuses an explicit request to run the server’s setup scripts', async () => {
    const task = createHomeTask()
    const started = await homeDispatcher.dispatch(startRequest(task.id, { setup: 'run' }))

    expect(started).toMatchObject({
      ok: true,
      result: { failedStage: 'remote_attach', lastError: expect.stringContaining('--setup skip') }
    })
    expect(workerCalls).toContainEqual({
      method: 'orchestration.federationAttachStart',
      ok: false,
      code: 'forbidden'
    })
    expect(workerRuntime.parts.workspaceCreation.createManagedWorktree).not.toHaveBeenCalled()
  })

  // Provenance-based ownership is covered in limited-access.test.ts; any workspace not its own is refused.
  it('refuses a worker in an existing workspace it did not create', async () => {
    const task = createHomeTask()
    const started = await homeDispatcher.dispatch(
      startRequest(task.id, { worktree: 'id:repo::server-own', repo: undefined, name: undefined })
    )

    expect(started).toMatchObject({
      ok: true,
      result: { failedStage: 'remote_attach', lastError: expect.stringContaining('limited access') }
    })
    expect(workerCalls).toContainEqual({
      method: 'orchestration.federationAttachStart',
      ok: false,
      code: 'forbidden'
    })
  })
})
