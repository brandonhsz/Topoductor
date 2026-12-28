import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DeviceRegistry } from '../server/pairing/device-registry'
import { DEVICE_REGISTRY_FILENAME } from '../server/pairing/mobile-pairing-files'
import { pairedCallerScopeOf } from '../server/pairing/runtime-access-lineage'
import {
  denyRpcMethodForCaller,
  privateFolderScopeOf,
  type RpcCallerScope
} from './rpc-caller-scope'
import type { RpcMethodPermission } from './rpc-method-permission'
import {
  admitPrivateFolderParams,
  insidePrivateFolder,
  type PrivateFolderRuntime
} from './private-folder-admission'
import { repoViewWorkspaceSet } from './paired-repo-view'

let dir: string
const root = join(tmpdir(), 'topo-private-folders', 'ana-1a2b3c4d5e')
const folder = { root, name: 'Ana', workspaceId: 'ws-ana' }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'topo-private-folder-scope-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const scopeOf = (registry: DeviceRegistry, deviceId: string) =>
  pairedCallerScopeOf(registry.getDevice(deviceId)!, registry.listDevices(), true)

const scope: RpcCallerScope = {
  kind: 'runtime-paired',
  grants: ['desktop-control'],
  browser: true,
  privateFolder: folder
}

// The host's lookups: the guest's folder workspace and one project worktree, with a terminal and
// an agent session in each.
const runtime: PrivateFolderRuntime = {
  parts: {
    catalog: {
      showManagedWorktree: async (selector) => {
        if (selector === 'name:ana' || selector === 'folder:ws-ana') {
          return { id: 'folder:ws-ana' }
        }
        if (selector === 'name:topo' || selector === 'repo-a::/src/topo') {
          return { id: 'repo-a::/src/topo' }
        }
        throw new Error('not found')
      }
    },
    queries: {
      showTerminal: async (handle) => ({
        worktreeId: handle === 'term-guest' ? 'folder:ws-ana' : 'repo-a::/src/topo'
      })
    },
    host: {
      openAgentSessionRecordStore: async () => ({
        getRecord: (sessionId) =>
          sessionId === 'chat-guest'
            ? { location: { workspaceId: 'folder:ws-ana' } }
            : sessionId === 'chat-owner'
              ? { location: { workspaceId: 'repo-a::/src/topo' } }
              : null
      })
    }
  }
}

const admit = (method: string, params: unknown) =>
  admitPrivateFolderParams(runtime, folder, method, params)

describe('a private-folder session', () => {
  it('works in its own folder workspace: terminals, agents and files there', async () => {
    for (const method of ['terminal.create', 'agentSession.create', 'files.read', 'git.status']) {
      expect(denyRpcMethodForCaller(scope, method, 'workspace', 'not-shared')).toBeNull()
    }
    expect(await admit('terminal.create', { worktree: 'folder:ws-ana', cwd: root })).toBeNull()
    expect(await admit('terminal.create', { worktree: 'name:ana' })).toBeNull()
    expect(await admit('terminal.send', { terminal: 'term-guest', text: 'ls' })).toBeNull()
    expect(await admit('agentSession.create', { worktree: 'id:folder:ws-ana' })).toBeNull()
    expect(await admit('agentSession.send', { sessionId: 'chat-guest' })).toBeNull()
    expect(await admit('files.read', { path: join(root, 'notes', 'a.md') })).toBeNull()
    expect(await admit('files.read', { path: 'notes/a.md' })).toBeNull()
  })

  it('cannot open a project, its terminals or its chats by RPC', async () => {
    expect(await admit('terminal.create', { worktree: 'name:topo' })).not.toBeNull()
    expect(await admit('terminal.create', { worktree: 'repo-a::/src/topo' })).not.toBeNull()
    expect(await admit('terminal.create', { worktree: 'name:unknown' })).not.toBeNull()
    expect(await admit('terminal.read', { terminal: 'term-owner' })).not.toBeNull()
    expect(await admit('agentSession.history', { sessionId: 'chat-owner' })).not.toBeNull()
    expect(
      await admit('agentSession.send', { envelope: { sessionId: 'chat-owner' } })
    ).not.toBeNull()
    expect(await admit('agentSession.history', { sessionId: 'unknown' })).not.toBeNull()
    expect(await admit('worktree.create', { repo: 'repo-a', name: 'x' })).not.toBeNull()
    expect(await admit('files.read', { path: '/src/topo/secret.ts' })).not.toBeNull()
    expect(
      await admit('files.read', { path: join(root, '..', 'bob-0000000000', 'x') })
    ).not.toBeNull()
    expect(await admit('files.read', { path: '~/.ssh/id_ed25519' })).not.toBeNull()
    expect(await admit('files.copy', { paths: [join(root, 'a'), '/etc/hosts'] })).not.toBeNull()
  })

  it.each<[string, RpcMethodPermission | undefined]>([
    ['settings.set', 'settings-write'],
    ['settings.webSessionStart', 'host-admin'],
    ['updater.install', 'host-admin'],
    ['accounts.list', 'accounts-admin'],
    ['skills.install', 'skills-admin'],
    ['pairing.createOffer', 'pairing-admin'],
    ['computer.click', 'desktop-control'],
    ['repo.add', 'workspace'],
    ['project.update', 'workspace'],
    ['projectGroup.create', 'workspace'],
    ['folderWorkspace.create', 'workspace'],
    ['orchestration.workerStart', 'workspace'],
    ['aiVault.search', 'workspace'],
    ['automation.create', 'workspace'],
    ['github.prs', 'workspace']
  ])('is refused the owner’s %s whatever its grants', (method, permission) => {
    expect(denyRpcMethodForCaller(scope, method, permission, 'not-shared')).toMatch(
      /private-folder session/
    )
  })

  it('reads the lists its Topo needs, kept to its workspace or empty', () => {
    for (const method of [
      'repo.list',
      'project.list',
      'projectGroup.list',
      'folderWorkspace.list'
    ]) {
      expect(denyRpcMethodForCaller(scope, method, 'workspace', 'not-shared')).toBeNull()
    }
  })

  it('is shown only its folder workspace and its group', () => {
    const { set, has } = repoViewWorkspaceSet(
      {
        listVisibleRepos: () => [{ id: 'repo-a', projectGroupId: 'g-projects' }],
        listVisibleFolderWorkspaces: () => [
          { id: 'ws-ana', projectGroupId: 'g-private' },
          { id: 'ws-bob', projectGroupId: 'g-private' }
        ]
      },
      { repoIds: [], folderWorkspaceIds: ['ws-ana'] }
    )
    expect(has('folder:ws-ana')).toBe(true)
    expect(has('folder:ws-bob')).toBe(false)
    expect(has('repo-a::/src/topo')).toBe(false)
    expect([...set.groupIds]).toEqual(['g-private'])
  })

  it('holds a phone relayed through it to its handshake', () => {
    const phone: RpcCallerScope = { kind: 'mobile', delegated: true, privateFolder: folder }
    expect(
      denyRpcMethodForCaller(phone, 'terminal.create', 'workspace', 'not-shared')
    ).not.toBeNull()
    expect(denyRpcMethodForCaller(phone, 'status.get', undefined, undefined)).toBeNull()
  })

  it('tells paths inside its folder from the rest', () => {
    expect(insidePrivateFolder(root, root)).toBe(true)
    expect(insidePrivateFolder(root, join(root, '..notas', 'a'))).toBe(true)
    expect(insidePrivateFolder(root, join(root, '..'))).toBe(false)
    expect(insidePrivateFolder('', join(root, 'a'))).toBe(false)
  })
})

describe('sessions with projects', () => {
  it('keep the access they had', () => {
    const projects: RpcCallerScope = {
      kind: 'runtime-paired',
      grants: [],
      browser: true,
      repoView: { repoIds: ['repo-a'] }
    }
    for (const method of ['terminal.create', 'files.read', 'agentSession.create', 'repo.add']) {
      expect(denyRpcMethodForCaller(projects, method, 'workspace', 'not-shared')).toBeNull()
    }
    expect(denyRpcMethodForCaller(projects, 'settings.set', 'settings-write', undefined)).toBeNull()
    expect(privateFolderScopeOf(projects)).toBeNull()
  })
})

describe('private folder on pairing rows', () => {
  it('reaches the link, every installation forked from it and every phone relayed through it, across restart', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Topo Cloud web', 'runtime', 'this-computer', [], {
      privateFolder: folder
    })
    registry.updateLastSeen(link.deviceId)
    const fork = registry.forkDeviceKey(
      link.deviceId,
      Buffer.alloc(32, 7).toString('base64'),
      'Browser key'
    )
    const [phone] = registry.upsertDelegatedMobileDevices(fork, [{ phoneKey: 'p', name: 'Pixel' }])
    const reloaded = new DeviceRegistry(dir)
    for (const deviceId of [link.deviceId, fork.deviceId, phone.deviceId]) {
      expect(privateFolderScopeOf(scopeOf(reloaded, deviceId))).toEqual(folder)
    }
  })

  it('replaces a repo view on the same row with its own workspace', () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Topo Cloud web', 'runtime', 'this-computer', [], {
      visibleRepoIds: ['repo-a'],
      privateFolder: folder
    })
    const linked = scopeOf(registry, link.deviceId)
    expect(linked.kind === 'runtime-paired' ? linked.repoView : null).toEqual({
      repoIds: [],
      folderWorkspaceIds: ['ws-ana']
    })
  })

  it('fails closed on an unreadable folder value: no workspace or path matches', async () => {
    const registry = new DeviceRegistry(dir)
    const link = registry.addDevice('Edited', 'runtime', 'this-computer', [], {
      privateFolder: folder
    })
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    const rows: Record<string, unknown>[] = JSON.parse(readFileSync(path, 'utf8'))
    rows[0].privateFolder = 'everything'
    writeFileSync(path, JSON.stringify(rows))
    const broken = privateFolderScopeOf(scopeOf(new DeviceRegistry(dir), link.deviceId))
    expect(broken).toEqual({ root: '', name: '', workspaceId: '' })
    expect(
      await admitPrivateFolderParams(runtime, broken!, 'terminal.create', { worktree: 'name:ana' })
    ).not.toBeNull()
    expect(
      await admitPrivateFolderParams(runtime, broken!, 'files.read', { path: join(root, 'a') })
    ).not.toBeNull()
  })

  it('is never stored on a phone pairing row', () => {
    const registry = new DeviceRegistry(dir)
    const phone = registry.addDevice('Phone', 'mobile', 'network', [], { privateFolder: folder })
    expect(registry.getDevice(phone.deviceId)?.privateFolder).toBeUndefined()
  })
})
