import { describe, expect, it } from 'vitest'
import { TopoRuntimeService } from '../../topo-runtime'
import type { RpcResponse } from '../core'
import { RpcDispatcher } from '../dispatcher'
import { loadAllRpcMethods } from '../methods/rpc-method-registry'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import { admitLimitedAccessParams, denyLimitedAccessMethod } from './limited-access-admission'
import { LIMITED_ACCESS_METHOD_RULES, limitedAccessRuleFor } from './limited-access-method-rules'
import { LIMITED_ACCESS_FORBIDDEN_NAMESPACES } from './limited-access-refusals'
import type { LimitedAccessRuntime } from './limited-access-ownership'
import { statusForCallerScope } from './limited-access-status'
import { ORCHESTRATION_REMOTE_OWNED_WORKERS_RUNTIME_CAPABILITY } from '../../../../shared/orchestration/orchestration-runtime-capabilities'

const ALL_RPC_METHODS = await loadAllRpcMethods()

const OWNER_DEVICE = 'device-a'
const LIMITED = { ownerDeviceIds: [OWNER_DEVICE, 'device-a-fork'] }
const LIMITED_SCOPE: RpcCallerScope = { kind: 'runtime-paired', grants: [], limited: LIMITED }
const FULL_SCOPE: RpcCallerScope = { kind: 'runtime-paired', grants: [] }

const WORKSPACES: Record<string, unknown> = {
  'id:owned': { kind: 'paired-device', deviceId: OWNER_DEVICE },
  'id:fork-owned': { kind: 'paired-device', deviceId: 'device-a-fork' },
  'id:host-own': { kind: 'host' },
  'id:other-link': { kind: 'paired-device', deviceId: 'device-b' },
  'id:legacy': undefined
}

function fakeRuntime(): LimitedAccessRuntime {
  return {
    parts: {
      catalog: {
        showManagedWorktree: async (selector) => {
          if (!(selector in WORKSPACES)) {
            throw new Error('selector_not_found')
          }
          return { creatorProvenance: WORKSPACES[selector] }
        }
      },
      queries: { showTerminal: async (handle) => ({ worktreeId: handle.replace(/^term-/, '') }) },
      host: {
        openAgentSessionRecordStore: async () => ({
          getRecord: (sessionId) =>
            sessionId.startsWith('session-')
              ? { location: { workspaceId: sessionId.slice('session-'.length) } }
              : null
        })
      }
    }
  }
}

const admit = (method: string, params: unknown) =>
  admitLimitedAccessParams(fakeRuntime(), LIMITED, method, params)

describe('limited access classification', () => {
  const workspaceMethods = ALL_RPC_METHODS.filter((method) => method.permission === 'workspace')

  it('classifies every workspace method, so a new one cannot ship unreviewed', () => {
    const unclassified = workspaceMethods
      .map((method) => method.name)
      .filter((name) => limitedAccessRuleFor(name) === undefined)
    expect(unclassified).toEqual([])
  })

  it('names only registered methods and allows nothing in a forbidden namespace', () => {
    const registered = new Set<string>(ALL_RPC_METHODS.map((method) => method.name))
    for (const [name, rule] of LIMITED_ACCESS_METHOD_RULES) {
      expect(registered.has(name), name).toBe(true)
      expect(
        rule !== 'forbidden' && LIMITED_ACCESS_FORBIDDEN_NAMESPACES.includes(name.split('.')[0]),
        name
      ).toBe(false)
    }
  })

  it('refuses every administrative tier and keeps a device managing its own credential', () => {
    for (const method of ALL_RPC_METHODS) {
      const denial = denyLimitedAccessMethod(method.name, method.permission)
      if (method.permission === 'device-self') {
        expect(denial, method.name).toBeNull()
      } else if (method.permission !== 'workspace') {
        expect(denial, method.name).not.toBeNull()
      }
    }
  })

  it('refuses an unclassified method by default', () => {
    expect(denyLimitedAccessMethod('terminal.methodFromTheFuture', 'workspace')).not.toBeNull()
  })
})

describe('limited access ownership', () => {
  it.each(['id:owned', 'id:fork-owned'])(
    'acts in a workspace its pairing created: %s',
    async (w) => {
      await expect(admit('terminal.create', { worktree: w })).resolves.toEqual({
        params: { worktree: w }
      })
    }
  )

  it.each(['id:host-own', 'id:other-link', 'id:legacy', 'id:missing', undefined])(
    'refuses a workspace it did not create: %s',
    async (worktree) => {
      await expect(admit('terminal.create', { worktree })).resolves.toHaveProperty('denial')
    }
  )

  it('checks terminals through the workspace they run in', async () => {
    await expect(admit('terminal.send', { terminal: 'term-owned' })).resolves.toHaveProperty(
      'params'
    )
    await expect(admit('terminal.send', { terminal: 'term-host-own' })).resolves.toHaveProperty(
      'denial'
    )
  })

  it('checks agent sessions through their recorded workspace', async () => {
    await expect(
      admit('agentSession.send', { envelope: { sessionId: 'session-owned' } })
    ).resolves.toHaveProperty('params')
    await expect(
      admit('agentSession.history', { sessionId: 'session-host-own' })
    ).resolves.toHaveProperty('denial')
    await expect(admit('agentSession.history', { sessionId: 'unknown' })).resolves.toHaveProperty(
      'denial'
    )
  })

  it('creates workspaces without setup scripts, hooks or a host parent', async () => {
    await expect(
      admit('worktree.create', { repo: 'id:repo', runHooks: true, approvedSetupHash: 'abc' })
    ).resolves.toEqual({
      params: { repo: 'id:repo', setupDecision: 'skip', runHooks: false, noParent: true }
    })
    await expect(
      admit('worktree.create', { repo: 'id:repo', parentWorktree: 'id:host-own' })
    ).resolves.toHaveProperty('denial')
  })

  it('starts agent sessions only by an owned workspace', async () => {
    await expect(admit('agentSession.create', { worktree: 'id:owned' })).resolves.toHaveProperty(
      'params'
    )
    await expect(
      admit('agentSession.create', { location: { workspaceId: 'owned' } })
    ).resolves.toHaveProperty('denial')
  })
})

describe('dispatch under limited access', () => {
  async function dispatch(scope: RpcCallerScope, method: string, params?: unknown) {
    // Terminals this host does not know resolve to no owned workspace, as the host's own do.
    const runtime = new TopoRuntimeService()
    return new RpcDispatcher({ runtime, methods: ALL_RPC_METHODS }).dispatch(
      { id: method, authToken: 'unused', method, params },
      { callerScope: scope }
    )
  }
  const code = (response: RpcResponse) => (response.ok ? null : response.error.code)

  it.each([
    ['settings.update', { settings: {} }],
    ['accounts.list', {}],
    ['skills.discover', {}],
    ['repo.add', { path: '/tmp/x' }],
    ['worktree.list', {}],
    ['terminal.read', { terminal: 'term_host' }],
    ['terminal.send', { terminal: 'term_host', text: 'rm -rf ~' }]
  ])('refuses %s', async (method, params) => {
    expect(code(await dispatch(LIMITED_SCOPE, method, params))).toBe('forbidden')
  })

  it('leaves a full link, including grants minted before access modes, unchanged', async () => {
    expect(code(await dispatch(FULL_SCOPE, 'terminal.read', { terminal: 'term_host' }))).not.toBe(
      'forbidden'
    )
  })

  it('still answers status to a limited link', async () => {
    expect((await dispatch(LIMITED_SCOPE, 'status.get')).ok).toBe(true)
  })

  it('offers a limited link no remote-owned workers, so its home attaches through federation', () => {
    const status = new TopoRuntimeService().parts.host.getStatus()
    expect(status.capabilities).toContain(ORCHESTRATION_REMOTE_OWNED_WORKERS_RUNTIME_CAPABILITY)
    expect(statusForCallerScope(status, FULL_SCOPE)).toBe(status)
    expect(statusForCallerScope(status, LIMITED_SCOPE).capabilities).not.toContain(
      ORCHESTRATION_REMOTE_OWNED_WORKERS_RUNTIME_CAPABILITY
    )
  })
})
